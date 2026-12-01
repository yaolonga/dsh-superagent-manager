import { type IncomingMessage, type Server, createServer, request as httpRequest } from 'node:http'
import { connect as netConnect } from 'node:net'
import type { Duplex } from 'node:stream'
import { listBindHostCandidates } from './exec.js'

interface ProxyEntry {
  key: string
  port: number
  bindIp: string
  server: Server
  ready: Promise<boolean>
}

const proxies = new Map<string, ProxyEntry>()

export function isLoopbackHost(host?: string | null): boolean {
  const h = String(host ?? '')
    .trim()
    .toLowerCase()
  return !h || h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]'
}

export function resolveProxyBindIp(panelHost: string, serverHost: string): string | null {
  if (isLoopbackHost(panelHost) && isLoopbackHost(serverHost)) return null
  const candidates = listBindHostCandidates().filter(ip => !isLoopbackHost(ip))
  const cleanPanel = String(panelHost ?? '').trim()
  if (cleanPanel && candidates.includes(cleanPanel)) return cleanPanel
  const cleanServer = String(serverHost ?? '').trim()
  if (cleanServer && cleanServer !== '0.0.0.0' && cleanServer !== '::' && !isLoopbackHost(cleanServer)) {
    return cleanServer
  }
  return candidates[0] ?? null
}

function rewriteUpstreamHeaders(req: IncomingMessage, port: number): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    out[key] = value
  }
  const targetHost = `127.0.0.1:${port}`
  out.host = targetHost
  if (out.origin !== undefined) {
    out.origin = `http://${targetHost}`
  }
  if (typeof out.referer === 'string') {
    out.referer = out.referer.replace(/^https?:\/\/[^/]+/i, `http://${targetHost}`)
  }
  return out
}

function rewriteLocation(location: string, port: number, publicHost: string): string {
  const escapedPort = String(port)
  return location.replace(new RegExp(`^http://(?:127\\.0\\.0\\.1|localhost):${escapedPort}(?=/|$|\\?)`, 'i'), `http://${publicHost}`)
}

function forwardUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, port: number): void {
  const targetHost = `127.0.0.1:${port}`
  const upstream = netConnect(port, '127.0.0.1', () => {
    const lines: string[] = [`${req.method ?? 'GET'} ${req.url ?? '/'} HTTP/1.1`]
    let sawHost = false
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i]
      const value = req.rawHeaders[i + 1]
      const lower = name.toLowerCase()
      if (lower === 'host') {
        lines.push(`Host: ${targetHost}`)
        sawHost = true
      } else if (lower === 'origin') {
        lines.push(`Origin: http://${targetHost}`)
      } else {
        lines.push(`${name}: ${value}`)
      }
    }
    if (!sawHost) lines.push(`Host: ${targetHost}`)
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (head.length > 0) upstream.write(head)
    upstream.pipe(socket)
    socket.pipe(upstream)
  })

  const cleanup = () => {
    if (!socket.destroyed) socket.destroy()
    if (!upstream.destroyed) upstream.destroy()
  }
  upstream.on('error', () => {
    if (!socket.destroyed) {
      socket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n')
    }
    cleanup()
  })
  socket.on('error', cleanup)
  upstream.on('close', () => {
    if (!socket.destroyed) socket.destroy()
  })
  socket.on('close', () => {
    if (!upstream.destroyed) upstream.destroy()
  })
}

export function ensurePanelProxy(port: number, bindIp: string): Promise<boolean> {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return Promise.resolve(false)
  if (!bindIp || isLoopbackHost(bindIp) || bindIp === '0.0.0.0' || bindIp === '::') {
    return Promise.resolve(false)
  }
  const key = `${bindIp}:${port}`
  const existing = proxies.get(key)
  if (existing) return existing.ready

  const server = createServer((req, res) => {
    const publicHost = String(req.headers.host || `${bindIp}:${port}`)
    const proxyReq = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        method: req.method,
        path: req.url,
        headers: rewriteUpstreamHeaders(req, port),
      },
      proxyRes => {
        const resHeaders: Record<string, string | string[]> = {}
        for (const [k, v] of Object.entries(proxyRes.headers)) {
          if (v === undefined) continue
          if (k.toLowerCase() === 'location' && typeof v === 'string') {
            resHeaders[k] = rewriteLocation(v, port, publicHost)
          } else {
            resHeaders[k] = v
          }
        }
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.statusMessage, resHeaders)
        proxyRes.pipe(res)
      },
    )

    proxyReq.on('error', err => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
        res.end(`DSH profile on 127.0.0.1:${port} is unavailable: ${err.message}\n`)
      } else if (!res.destroyed) {
        res.destroy()
      }
    })

    req.on('aborted', () => proxyReq.destroy())
    req.pipe(proxyReq)
  })

  server.on('upgrade', (req, socket, head) => {
    forwardUpgrade(req, socket, head, port)
  })

  const ready = new Promise<boolean>(resolve => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.removeListener('listening', onListening)
      proxies.delete(key)
      console.warn(`[panel-proxy] failed to listen on ${bindIp}:${port}: ${err.message}`)
      resolve(false)
    }
    const onListening = () => {
      server.removeListener('error', onError)
      server.on('error', err => {
        console.warn(`[panel-proxy] runtime error on ${bindIp}:${port}: ${err.message}`)
      })
      console.log(`[panel-proxy] ${bindIp}:${port} -> 127.0.0.1:${port}`)
      resolve(true)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, bindIp)
  })

  proxies.set(key, { key, port, bindIp, server, ready })
  return ready
}

export function closePanelProxy(port: number): void {
  for (const [key, entry] of proxies.entries()) {
    if (entry.port !== port) continue
    proxies.delete(key)
    try {
      entry.server.close()
    } catch {
      /* ignore */
    }
  }
}

export function closeAllPanelProxies(): void {
  for (const [key, entry] of proxies.entries()) {
    proxies.delete(key)
    try {
      entry.server.close()
    } catch {
      /* ignore */
    }
  }
}
