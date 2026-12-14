import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { PATHS } from '../../infra/exec.js'
import { rtExists, rtReadJson, rtWriteText } from '../../infra/runtime.js'

export type HubClientType = 'executor' | 'superagent'
export interface HubClient {
  id: string
  name: string
  type: HubClientType
  token: string
  createdAt: string
  revokedAt?: string
}
interface HubStoreFile { version: 1; clients: HubClient[] }
const path = process.env.DSH_SAM_HUB_STATE_FILE || `${PATHS.state}/execution-hub.json`
const digest = (token: string) => createHash('sha256').update(token).digest('hex')

function read(): HubStoreFile {
  if (!rtExists(path)) return { version: 1, clients: [] }
  const parsed = rtReadJson<HubStoreFile>(path)
  return parsed?.version === 1 && Array.isArray(parsed.clients) ? parsed : { version: 1, clients: [] }
}
function save(data: HubStoreFile): void { rtWriteText(path, `${JSON.stringify(data, null, 2)}\n`, 0o600) }

export function createHubClient(input: { name: string; type: HubClientType; token?: string }) {
  const name = input.name.trim()
  if (!name || name.length > 100) throw new Error('客户端名称不能为空且不能超过 100 个字符')
  if (input.type !== 'executor' && input.type !== 'superagent') throw new Error('无效的客户端类型')
  const token = input.token?.trim() || randomBytes(32).toString('base64url')
  if (token.length < 16 || token.length > 512) throw new Error('Token 长度必须为 16 到 512 个字符')
  if (!/^[a-zA-Z0-9!#$%&'*+.^_`|~-]+$/.test(token)) throw new Error('Token 含有 WebSocket 不支持的字符，请使用随机生成的 Token')
  const data = read()
  if (data.clients.some(item => item.token === token)) throw new Error('此 Token 已使用，请为新客户端生成独立的 Token')
  const client: HubClient = { id: randomUUID(), name, type: input.type, token, createdAt: new Date().toISOString() }
  data.clients.push(client)
  save(data)
  return client
}

export function authenticateHubToken(token: string | undefined, type?: HubClientType): HubClient | undefined {
  if (!token) return undefined
  const tokenHash = digest(token)
  const expected = Buffer.from(tokenHash, 'hex')
  return read().clients.find(item => {
    if (item.revokedAt || (type && item.type !== type)) return false
    const candidate = Buffer.from(digest(item.token), 'hex')
    return candidate.length === expected.length && timingSafeEqual(candidate, expected)
  })
}

export function listHubClients() { return read().clients }
export function revokeHubClient(id: string): HubClient | undefined {
  const data = read()
  const client = data.clients.find(item => item.id === id && !item.revokedAt)
  if (!client) return undefined
  client.revokedAt = new Date().toISOString()
  save(data)
  return client
}
