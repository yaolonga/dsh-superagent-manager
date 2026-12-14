import { randomUUID } from 'node:crypto'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { HOST, PORT } from '../../infra/exec.js'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import { authenticateHubToken, createHubClient, listHubClients, revokeHubClient, type HubClientType } from './store.js'
import { listHubConnectionAddresses } from './connection-addresses.js'

interface HubChannel {
  id: string
  controller: WebSocket
  clientId: string
  relay?: WebSocket
  requested: boolean
  ready: boolean
  deadline: ReturnType<typeof setTimeout>
}
interface HubNode {
  nodeId: string
  nodeCredentialId: string
  connectedAt: string
  node: WebSocket
  channels: Map<string, HubChannel>
  nodeSeenAt: string
  controllerSeenAt?: string
  nodeInfo?: { nodeIncarnation?: string; hostname?: string; platform?: string; arch?: string; agentHostVersion?: string; stateDir?: string; providers?: unknown[]; activeAttempts?: unknown[] }
}
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024
const byteLength = (data: RawData) => Array.isArray(data) ? data.reduce((total, item) => total + item.byteLength, 0) : data.byteLength
const rawText = (data: RawData) => Array.isArray(data)
  ? Buffer.concat(data).toString('utf8')
  : data instanceof ArrayBuffer ? Buffer.from(new Uint8Array(data)).toString('utf8') : Buffer.from(data).toString('utf8')
const tokenOf = (req: IncomingMessage) => {
  const header = req.headers.authorization
  if (typeof header === 'string' && header.startsWith('Bearer ')) return header.slice(7).trim()
  const protocols = req.headers['sec-websocket-protocol']
  if (typeof protocols === 'string') return protocols.split(',').map(value => value.trim()).find(value => value.startsWith('bearer.'))?.slice(7)
}
const sendHttp = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

export class ExecutionHub {
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024, perMessageDeflate: false })
  private readonly nodes = new Map<string, HubNode>()
  private readonly pendingNodes = new Map<WebSocket, string>()
  private readonly heartbeat: ReturnType<typeof setInterval>
  constructor(private readonly server: Server) {
    server.on('upgrade', this.upgrade)
    const waiting = new WeakSet<WebSocket>()
    this.heartbeat = setInterval(() => {
      for (const socket of this.wss.clients) {
        if (socket.readyState !== WebSocket.OPEN) continue
        if (waiting.has(socket)) { socket.terminate(); continue }
        waiting.add(socket)
        socket.once('pong', () => waiting.delete(socket))
        socket.ping()
      }
    }, 20_000)
    this.heartbeat.unref()
  }

  private upgrade = (req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (!url.pathname.startsWith('/ws/execution-hub/')) return
    const route = url.pathname.slice('/ws/execution-hub/'.length)
    const type: HubClientType | undefined = route === 'node' || route === 'channel' ? 'executor' : route === 'controller' ? 'superagent' : undefined
    if (!type) { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); return }
    const client = authenticateHubToken(tokenOf(req), type)
    if (!client) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); socket.destroy(); return }
    const node = this.nodes.get(url.searchParams.get('nodeId')?.trim() ?? '')
    const channel = node?.channels.get(url.searchParams.get('channelId') ?? '')
    if (route !== 'node' && (!node || node.node.readyState !== WebSocket.OPEN)) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); socket.destroy(); return
    }
    if (route === 'channel' && (node?.nodeCredentialId !== client.id || !channel?.requested || channel.relay)) {
      socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n'); socket.destroy(); return
    }
    this.wss.handleUpgrade(req, socket, head, ws => {
      ws.on('error', () => ws.terminate())
      if (route === 'node') this.connectNode(ws, client.id)
      else if (route === 'channel') this.connectRelay(ws, node!, channel!)
      else this.connectController(ws, client.id, node!)
    })
  }

  private connectNode(socket: WebSocket, credentialId: string): void {
    let node: HubNode | undefined
    this.pendingNodes.set(socket, credentialId)
    const deadline = setTimeout(() => socket.close(4008, 'Missing hub.register'), 15_000)
    socket.on('pong', () => { if (node) node.nodeSeenAt = new Date().toISOString() })
    socket.on('message', (data: RawData, binary: boolean) => {
      if (socket.readyState !== WebSocket.OPEN) return
      if (binary) return socket.close(4002, 'Registration requires JSON')
      try {
        const message = JSON.parse(rawText(data))
        if (node) {
          if (this.nodes.get(node.nodeId) !== node) return
          node.nodeSeenAt = new Date().toISOString()
          if (message.method === 'hub.ping' && message.id != null) {
            socket.send(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { version: 2 } }))
          }
          return
        }
        if (message.method !== 'hub.register' || message.id == null || message.params?.version !== 2
          || !message.params?.nodeId?.trim() || !message.params.nodeIncarnation?.trim()) {
          return socket.close(4002, 'Expected hub.register v2')
        }
        const nodeId = message.params.nodeId.trim()
        const previous = this.nodes.get(nodeId)
        if (previous && previous.nodeCredentialId !== credentialId) return socket.close(4003, 'Node already registered')
        if (previous) this.disconnectNode(previous, 'Node reconnected')
        clearTimeout(deadline)
        this.pendingNodes.delete(socket)
        const now = new Date().toISOString()
        node = { nodeId, nodeCredentialId: credentialId, channels: new Map(), connectedAt: now,
          node: socket, nodeSeenAt: now, nodeInfo: message.params }
        this.nodes.set(nodeId, node)
        socket.send(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { version: 2 } }))
      } catch { socket.close(4002, 'Invalid registration') }
    })
    socket.on('close', () => {
      clearTimeout(deadline)
      this.pendingNodes.delete(socket)
      if (node) this.disconnectNode(node, 'Node disconnected')
    })
  }

  private disconnectNode(node: HubNode, reason: string) {
    if (this.nodes.get(node.nodeId) !== node) return
    this.nodes.delete(node.nodeId)
    for (const channel of node.channels.values()) this.disconnectChannel(node, channel, reason)
    node.node.close(4008, reason)
  }

  private disconnectChannel(node: HubNode, channel: HubChannel, reason: string) {
    if (!node.channels.delete(channel.id)) return
    clearTimeout(channel.deadline)
    channel.controller.close(4004, reason)
    channel.relay?.close(4004, reason)
    node.controllerSeenAt = new Date().toISOString()
  }

  private connectController(socket: WebSocket, credentialId: string, node: HubNode): void {
    const id = randomUUID()
    const channel: HubChannel = { id, controller: socket, clientId: credentialId, requested: false, ready: false,
      deadline: setTimeout(() => this.disconnectChannel(node, channel, 'Hub handshake timeout'), 30_000) }
    node.channels.set(id, channel)
    socket.on('close', () => this.disconnectChannel(node, channel, 'Controller disconnected'))
    socket.on('message', (data: RawData, binary: boolean) => {
      if (!node.channels.has(id)) return
      node.controllerSeenAt = new Date().toISOString()
      if (!channel.requested) {
        let message
        try { message = !binary && JSON.parse(rawText(data)) } catch { return socket.close(4002, 'Invalid hub.ready') }
        if (message?.method !== 'hub.ready' || message.params?.nodeId !== node.nodeId || message.params.version !== 2) {
          return socket.close(4002, 'Expected hub.ready v2')
        }
        channel.requested = true
        node.node.send(JSON.stringify({ jsonrpc: '2.0', method: 'hub.attach', params: { channelId: id, clientId: credentialId } }))
        return
      }
      if (channel.relay?.readyState !== WebSocket.OPEN) return socket.close(4002, 'Channel not ready')
      this.forward(channel.relay, data, binary, socket)
    })
  }

  private connectRelay(socket: WebSocket, node: HubNode, channel: HubChannel) {
    channel.relay = socket
    socket.on('close', (code) => this.disconnectChannel(node, channel,
      code === 4003 ? 'Owner mismatch' : 'AgentHost channel closed'))
    socket.on('message', (data: RawData, binary: boolean) => {
      if (!node.channels.has(channel.id) || channel.controller.readyState !== WebSocket.OPEN) return
      node.nodeSeenAt = new Date().toISOString()
      if (!channel.ready && !binary) {
        try {
          const message = JSON.parse(rawText(data))
          if (message?.method === 'hub.bound') {
            const params = message.params
            if (params?.nodeId !== node.nodeId || params.nodeIncarnation !== node.nodeInfo?.nodeIncarnation
              || typeof params.controlPlaneIncarnation !== 'string' || !params.controlPlaneIncarnation.trim()) {
              return this.disconnectChannel(node, channel, 'Invalid hub.bound identity')
            }
            channel.ready = true
            clearTimeout(channel.deadline)
          }
        } catch { return socket.close(4002, 'Invalid handshake') }
      }
      this.forward(channel.controller, data, binary, socket)
    })
  }
  private forward(destination: WebSocket, data: RawData, binary: boolean, source: WebSocket): void {
    if (destination.bufferedAmount + byteLength(data) > MAX_BUFFERED_BYTES) return source.close(4009, 'Hub relay backpressure limit exceeded')
    destination.send(data, { binary })
  }

  listNodes() {
    return [...this.nodes.values()].map(node => ({
      relayVersion: 2,
      nodeId: node.nodeId, createdAt: node.connectedAt,
      nodeConnected: node.node?.readyState === WebSocket.OPEN,
      controllerConnected: [...node.channels.values()].some(channel => channel.ready && channel.controller.readyState === WebSocket.OPEN),
      nodeSeenAt: node.nodeSeenAt ?? null, controllerSeenAt: node.controllerSeenAt ?? null,
      executorClientId: node.nodeCredentialId,
      node: node.nodeInfo ? { nodeIncarnation: node.nodeInfo.nodeIncarnation, hostname: node.nodeInfo.hostname, platform: node.nodeInfo.platform, arch: node.nodeInfo.arch,
        agentHostVersion: node.nodeInfo.agentHostVersion, stateDir: node.nodeInfo.stateDir, providers: node.nodeInfo.providers,
        activeAttemptCount: Array.isArray(node.nodeInfo.activeAttempts) ? node.nodeInfo.activeAttempts.length : undefined } : null,
    }))
  }
  attached(nodeId: string, clientId: string) {
    return [...(this.nodes.get(nodeId)?.channels.values() ?? [])].some(channel => channel.ready && channel.clientId === clientId)
  }
  discoverNodes(token: string | undefined) {
    if (!authenticateHubToken(token, 'superagent')) throw new Error('无效的 SuperAgent Hub 令牌')
    return this.listNodes().filter(node => node.nodeConnected)
  }
  async lifecycleNode(nodeId: string, action: 'start' | 'restart' | 'stop'): Promise<unknown> {
    const node = this.nodes.get(nodeId)
    if (!node?.node || node.node.readyState !== WebSocket.OPEN) throw new Error('执行器节点当前未连接 Hub')
    const id = `hub-${randomUUID()}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error('节点生命周期命令等待超时')) }, 10_000)
      const disconnected = () => { cleanup(); reject(new Error('执行器节点在确认操作前断开连接')) }
      const cleanup = () => {
        clearTimeout(timer)
        node.node.off('message', onMessage)
        node.node.off('close', disconnected)
      }
      const onMessage = (data: RawData, binary: boolean) => {
        if (binary) return
        try {
          const message = JSON.parse(rawText(data)) as { id?: string; result?: { accepted?: boolean; message?: string }; error?: { message?: string } }
          if (message.id !== id) return
          cleanup()
          if (message.error) reject(new Error(message.error.message ?? '节点命令失败'))
          else if (message.result?.accepted !== true) reject(new Error(message.result?.message ?? '执行器节点未接受操作'))
          else resolve(message.result)
        } catch { /* Other JSON-RPC traffic continues through the relay. */ }
      }
      node.node.on('message', onMessage)
      node.node.once('close', disconnected)
      node.node.send(JSON.stringify({ jsonrpc: '2.0', id, method: 'node.lifecycle', params: { action, requestId: id } }), error => {
        if (error) { cleanup(); reject(error) }
      })
    })
  }
  revokeClient(id: string): boolean {
    const client = revokeHubClient(id)
    if (!client) return false
    if (client.type === 'executor') {
      for (const [socket, credentialId] of this.pendingNodes) {
        if (credentialId === id) socket.close(4008, 'Hub client revoked')
      }
    }
    for (const node of this.nodes.values()) {
      if (client.type === 'executor' && node.nodeCredentialId === id) this.disconnectNode(node, 'Hub client revoked')
      if (client.type === 'superagent') {
        for (const channel of node.channels.values()) if (channel.clientId === id) this.disconnectChannel(node, channel, 'Hub client revoked')
      }
    }
    return true
  }
  close(): void {
    this.server.off('upgrade', this.upgrade)
    clearInterval(this.heartbeat)
    for (const node of this.nodes.values()) this.disconnectNode(node, 'Manager stopping')
    for (const socket of this.wss.clients) socket.close(1001, 'Manager stopping')
    this.wss.close()
  }
}

export function routeExecutionHub(req: IncomingMessage, res: ServerResponse, url: URL, hub: ExecutionHub,
  context: { readBody(request: IncomingMessage): Promise<any>; json(res: ServerResponse, status: number, body: unknown): void }) {
  if (url.pathname === '/api/execution-hub/nodes' && req.method === 'GET') {
    try { context.json(res, 200, { nodes: hub.discoverNodes(tokenOf(req)) }) }
    catch { sendHttp(res, 401, { error: '无效的 SuperAgent Hub 令牌' }) }
    return true
  }
  if (url.pathname === '/api/execution-hub' && req.method === 'GET') {
    const nodes = hub.listNodes()
    const clients = listHubClients().map(client => {
      const nodeIds = client.type === 'executor'
        ? nodes.filter(node => node.executorClientId === client.id).map(node => node.nodeId)
        : nodes.filter(node => hub.attached(node.nodeId, client.id)).map(node => node.nodeId)
      return { ...client, connected: client.type === 'executor'
        ? nodes.some(node => node.executorClientId === client.id && node.nodeConnected)
        : nodeIds.length > 0, nodeIds }
    })
    const secure = (req.headers['x-forwarded-proto'] ?? '').toString().split(',')[0]?.trim() === 'https'
      || (req.socket as import('node:tls').TLSSocket).encrypted === true
    context.json(res, 200, { clients, nodes, connectionAddresses: listHubConnectionAddresses(HOST, PORT, secure ? 'wss' : 'ws') }); return true
  }
  if (url.pathname === '/api/execution-hub/clients' && req.method === 'POST') {
    return context.readBody(req).then(body => {
      try { context.json(res, 201, { client: createHubClient(body) }) }
      catch (error) { context.json(res, 400, { error: String((error as Error).message ?? error) }) }
      return true
    })
  }
  const revoke = /^\/api\/execution-hub\/clients\/([^/]+)\/revoke$/.exec(url.pathname)
  if (revoke && req.method === 'POST') {
    const ok = hub.revokeClient(revoke[1]!)
    context.json(res, ok ? 200 : 404, { ok }); return true
  }
  const action = /^\/api\/execution-hub\/nodes\/([^/]+)\/(start|restart|stop)$/.exec(url.pathname)
  if (action && req.method === 'POST') {
    const [, nodeId, operation] = action
    return hub.lifecycleNode(decodeURIComponent(nodeId!), operation as 'start' | 'restart' | 'stop')
      .then(result => context.json(res, 200, { ok: true, result }))
      .catch(error => context.json(res, 409, { ok: false, error: String((error as Error).message ?? error) }))
      .then(() => true)
  }
  return false
}
