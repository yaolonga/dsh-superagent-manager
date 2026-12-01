import { createServer } from 'node:http'
import { connect as netConnect } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { listBindHostCandidates } from '../src/server/infra/exec.js'
import {
  closeAllPanelProxies,
  closePanelProxy,
  ensurePanelProxy,
  isLoopbackHost,
  resolveProxyBindIp,
} from '../src/server/infra/panel-proxy.js'

afterEach(() => {
  closeAllPanelProxies()
})

describe('panel-proxy helpers', () => {
  it('identifies loopback hosts accurately', () => {
    expect(isLoopbackHost('127.0.0.1')).toBe(true)
    expect(isLoopbackHost('localhost')).toBe(true)
    expect(isLoopbackHost('::1')).toBe(true)
    expect(isLoopbackHost('10.1.102.71')).toBe(false)
    expect(isLoopbackHost('0.0.0.0')).toBe(false)
  })

  it('returns null bind IP in pure local mode', () => {
    expect(resolveProxyBindIp('127.0.0.1', '127.0.0.1')).toBeNull()
    expect(resolveProxyBindIp('localhost', '127.0.0.1')).toBeNull()
  })
})

describe('panel-proxy HTTP and WebSocket forwarding', () => {
  it('rewrites Host/Origin/Location and tunnels Upgrade requests', async () => {
    const lanIp = listBindHostCandidates().find(ip => !isLoopbackHost(ip))
    if (!lanIp) return

    const upstream = createServer((req, res) => {
      if (req.url === '/redirect') {
        const addr = upstream.address()
        const port = typeof addr === 'object' && addr ? addr.port : 0
        res.writeHead(303, { location: `http://127.0.0.1:${port}/dashboard` })
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          host: req.headers.host,
          origin: req.headers.origin ?? null,
          xOrch: req.headers['x-orchestrator-request'] ?? null,
        }),
      )
    })

    upstream.on('upgrade', (req, socket) => {
      const host = req.headers.host ?? ''
      const origin = req.headers.origin ?? ''
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-Seen-Host: ${host}\r\nX-Seen-Origin: ${origin}\r\n\r\nhello-ws`,
      )
      socket.end()
    })

    const port = await new Promise<number>(resolve => {
      upstream.listen(0, '127.0.0.1', () => {
        const addr = upstream.address()
        resolve(typeof addr === 'object' && addr ? addr.port : 0)
      })
    })

    try {
      const ok = await ensurePanelProxy(port, lanIp)
      expect(ok).toBe(true)

      // 1. Verify Host & Origin rewriting for dsh-superagent sameOrigin check
      const res = await fetch(`http://${lanIp}:${port}/orchestrator/api/state`, {
        headers: {
          origin: `http://${lanIp}:${port}`,
          'x-orchestrator-request': '1',
        },
      })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { host: string; origin: string; xOrch: string }
      expect(body.host).toBe(`127.0.0.1:${port}`)
      expect(body.origin).toBe(`http://127.0.0.1:${port}`)
      expect(body.xOrch).toBe('1')

      // 2. Verify Location header rewriting on redirect
      const redir = await fetch(`http://${lanIp}:${port}/redirect`, { redirect: 'manual' })
      expect(redir.status).toBe(303)
      expect(redir.headers.get('location')).toBe(`http://${lanIp}:${port}/dashboard`)

      // 3. Verify Upgrade / WebSocket tunneling
      const wsPayload = await new Promise<string>((resolve, reject) => {
        const sock = netConnect(port, lanIp, () => {
          sock.write(
            `GET /ws HTTP/1.1\r\nHost: ${lanIp}:${port}\r\nOrigin: http://${lanIp}:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n`,
          )
        })
        let data = ''
        sock.on('data', chunk => {
          data += chunk.toString('utf8')
        })
        sock.on('end', () => resolve(data))
        sock.on('error', reject)
      })
      expect(wsPayload).toContain('101 Switching Protocols')
      expect(wsPayload).toContain(`X-Seen-Host: 127.0.0.1:${port}`)
      expect(wsPayload).toContain(`X-Seen-Origin: http://127.0.0.1:${port}`)
      expect(wsPayload).toContain('hello-ws')
    } finally {
      closePanelProxy(port)
      await new Promise<void>(resolve => upstream.close(() => resolve()))
    }
  })
})
