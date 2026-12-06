import { posix } from 'node:path'
import type { ReleaseWorkflow } from '../../shared/release-workflow.js'
import type { ProfileHealth, ProfileModel, ProfileSharedVar } from '../../shared/types.js'
import { LOGS, PATHS, PROFILES, PROJECTS, isPortListening } from './exec.js'
import { rtExists, rtListDir, rtReadJson, rtReadText, rtStat } from './runtime.js'

export const listDir = rtListDir
export const readJson = rtReadJson

export interface OverlayInfo {
  host?: string
  port?: number
  stateDir?: string
  feishu?: boolean
  dingtalk?: boolean
}

export interface DshSuperagentYamlConfig {
  stateDir?: string
  skillEnvFile?: string
}

function parseYamlScalar(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('"')) {
    let out = ''
    for (let i = 1; i < trimmed.length; i++) {
      const ch = trimmed[i]
      if (ch === '\\' && i + 1 < trimmed.length) {
        const next = trimmed[i + 1]
        if (next === 'n') out += '\n'
        else if (next === 't') out += '\t'
        else out += next
        i++
        continue
      }
      if (ch === '"') return out
      out += ch
    }
    return out
  }
  if (trimmed.startsWith("'")) {
    let out = ''
    for (let i = 1; i < trimmed.length; i++) {
      const ch = trimmed[i]
      if (ch === "'" && trimmed[i + 1] === "'") {
        out += "'"
        i++
        continue
      }
      if (ch === "'") return out
      out += ch
    }
    return out
  }
  const commentIdx = trimmed.search(/\s+#/)
  const bare = (commentIdx >= 0 ? trimmed.slice(0, commentIdx) : trimmed).trim()
  if (bare === 'null' || bare === '~') return ''
  return bare
}

/** Extracts `stateDir` and `skillEnvFile` from the `dsh-superagent` entry in a Cordis patch YAML file. */
export function readDshSuperagentYamlConfig(text: string): DshSuperagentYamlConfig {
  const out: DshSuperagentYamlConfig = {}
  const lines = text.split(/\r?\n/)
  let entryIndent = -1
  let configIndent = -1
  let fieldIndent = -1

  for (const line of lines) {
    if (!line.trim() || /^\s*#/.test(line)) continue
    const indent = line.match(/^(\s*)/)?.[1].length ?? 0

    const itemMatch = /^(\s*)-\s+id:\s*(.+)$/.exec(line)
    if (itemMatch) {
      const id = parseYamlScalar(itemMatch[2])
      if (id === 'dsh-superagent') {
        entryIndent = itemMatch[1].length
        configIndent = -1
        fieldIndent = -1
      } else if (entryIndent >= 0 && indent <= entryIndent) {
        entryIndent = -1
        configIndent = -1
        fieldIndent = -1
      }
      continue
    }

    if (entryIndent < 0) continue
    if (indent <= entryIndent && !/^\s*-/.test(line)) {
      entryIndent = -1
      configIndent = -1
      fieldIndent = -1
      continue
    }

    if (configIndent < 0) {
      if (/^\s*config:\s*(?:#.*)?$/.test(line)) {
        configIndent = indent
        fieldIndent = -1
      }
      continue
    }

    if (indent <= configIndent) {
      configIndent = -1
      fieldIndent = -1
      continue
    }

    if (fieldIndent < 0) fieldIndent = indent
    if (indent !== fieldIndent) continue

    const kv = /^\s*(stateDir|skillEnvFile):\s*(.*)$/.exec(line)
    if (!kv) continue
    const val = parseYamlScalar(kv[2])
    if (kv[1] === 'stateDir' && val) out.stateDir = val
    if (kv[1] === 'skillEnvFile') out.skillEnvFile = val
  }

  return out
}

export function readOverlay(profile: string): OverlayInfo {
  const path = posix.join(PROJECTS, profile, 'machine.patch.yml')
  if (!rtExists(path)) return {}
  const text = rtReadText(path)
  const host = /^\s*host:\s*(\S+)/m.exec(text)?.[1]?.trim()
  const port = /^\s*port:\s*(\d+)/m.exec(text)?.[1]
  const stateDir = /^\s*stateDir:\s*(.+)$/m.exec(text)?.[1]?.trim()
  const feishu = /- id:\s*dsh-superagent-feishu\s*\n\s*disabled:\s*false/.test(text)
  const dingtalk = /- id:\s*dsh-superagent-dingtalk\s*\n\s*disabled:\s*false/.test(text)
  return { host, port: port ? Number(port) : undefined, stateDir, feishu, dingtalk }
}

/**
 * Resolves the active `stateDir` and `skillEnvFile` for a profile before writing `skill-env.json`.
 * Precedence matches Cordis patch order: `machine.patch.yml` > `cordis.patch.yml` > live `state` > default.
 */
export function resolveProfileSkillEnvPaths(
  profile: string,
  options?: { liveSkillEnvFile?: string },
): { stateDir: string; skillEnvFile: string } {
  const overlayPath = posix.join(PROJECTS, profile, 'machine.patch.yml')
  const cordisPatchPath = posix.join(PROFILES, profile, 'cordis.patch.yml')
  const overlayCfg = rtExists(overlayPath) ? readDshSuperagentYamlConfig(rtReadText(overlayPath)) : {}
  const cordisCfg = rtExists(cordisPatchPath) ? readDshSuperagentYamlConfig(rtReadText(cordisPatchPath)) : {}

  const stateDir = overlayCfg.stateDir || cordisCfg.stateDir || posix.join(PROJECTS, profile, 'state')
  const configuredSkillEnvFile =
    ('skillEnvFile' in overlayCfg
      ? overlayCfg.skillEnvFile
      : 'skillEnvFile' in cordisCfg
        ? cordisCfg.skillEnvFile
        : options?.liveSkillEnvFile?.trim()) || ''

  if (configuredSkillEnvFile && !configuredSkillEnvFile.startsWith('/')) {
    throw new Error(`Profile ${profile} 的 skillEnvFile 必须是绝对路径：${configuredSkillEnvFile}`)
  }

  return {
    stateDir,
    skillEnvFile: configuredSkillEnvFile || posix.join(stateDir, 'credentials', 'skill-env.json'),
  }
}

export async function readLiveSkillEnvFile(profile: string): Promise<string | undefined> {
  const overlay = readOverlay(profile)
  if (!overlay.port || !isPortListening(overlay.port)) return undefined
  try {
    const client = await management(overlay.port)
    if (!client) return undefined
    const state = await client.get('state')
    const raw = state?.setup?.machine?.skillEnvFile
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined
  } catch {
    return undefined
  }
}

export interface ProjectMeta {
  alias?: string | null
  repo?: string
  branch?: string
  allow?: string
  clone?: string
  createdBy?: string
  plugins?: string[]
  model?: ProfileModel | null
  /** Shared providers synced to this profile; absent or null means all of them. */
  providers?: string[] | null
  templateId?: string | null
  /** null/缺失继承模板；独立发布规则写入运行时 delivery 的 managed 段。 */
  releaseWorkflow?: ReleaseWorkflow | null
  executorType?: 'dsh' | 'codex' | 'claude-code'
  pendingExecutorSync?: boolean
  skills?: string[]
  skillEnv?: Record<string, Record<string, string>>
  skillEnvRefs?: Record<string, Record<string, string>>
  mcps?: string[]
  mcpEnv?: Record<string, Record<string, string>>
  mcpEnvRefs?: Record<string, Record<string, string>>
  sharedEnv?: ProfileSharedVar[]
  /** 兼容已存的代码库引用，资源配置不迁移仓库或身份。 */
  repository?: {
    provider?: 'github' | 'gitea'
    baseUrl?: string
    repo?: string
    identityRef?: string | null
    branch?: string
  }
  createdAt?: string
  feishu?: {
    chatId?: string | null
    name?: string
    listen?: string
    syncChat?: string | null
    otherChats?: string
  } | null
  dingtalk?: {
    chatId?: string | null
    name?: string
    listen?: string
    directMessages?: boolean
    otherChats?: string
  } | null
}

export function readProject(profile: string): ProjectMeta {
  return rtReadJson<ProjectMeta>(posix.join(PROJECTS, profile, 'project.json')) ?? {}
}

export function readProfilePackage(profile: string): { dependencies: Record<string, string>; bundles: string[] } {
  const pkg = rtReadJson<any>(posix.join(PROFILES, profile, 'package.json'))
  return {
    dependencies: pkg?.dependencies ?? {},
    bundles: pkg?.dsh?.profile?.bundles ?? [],
  }
}

export const normalizeKey = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .replace(/^['"]+/, '')
    .replace(/['"]+$/, '')
    .replace(/[,;]+\s*$/, '')
    .trim()

export function keyFromEnv(name: string, envFile = PATHS.envFile): string {
  if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return ''
  if (!rtExists(envFile)) return ''
  const hit = new RegExp(`^\\s*(?:export\\s+)?${name}=['"]?([^'"\\n]+)['"]?\\s*$`, 'm').exec(rtReadText(envFile))
  return normalizeKey(hit?.[1])
}

let panelTokenCache: { key: string; byPort: Map<number, { token: string; log: string; host: string } | undefined> } = {
  key: '',
  byPort: new Map(),
}

export function panelToken(port?: number, logsDir = LOGS): { token: string; log: string; host: string } | undefined {
  if (!port || !rtExists(logsDir)) return undefined
  const entries = rtListDir(logsDir)
  const key = `${logsDir}:${rtStat(logsDir).mtimeMs}:${entries.length}`
  if (panelTokenCache.key !== key) panelTokenCache = { key, byPort: new Map() }
  if (panelTokenCache.byPort.has(port)) return panelTokenCache.byPort.get(port)

  const logs = entries
    .filter(entry => entry.isFile() && entry.name.endsWith('.log'))
    .map(entry => ({ name: entry.name, at: rtStat(posix.join(logsDir, entry.name)).mtimeMs }))
    .sort((a, b) => b.at - a.at)

  let found: { token: string; log: string; host: string } | undefined
  for (const log of logs) {
    const text = rtReadText(posix.join(logsDir, log.name))
    const hit = new RegExp(`http://([^/\\s:]+):${port}/\\?token=([A-Za-z0-9_-]+)`).exec(text)
    if (hit) {
      found = { host: hit[1], token: hit[2], log: log.name }
      break
    }
  }
  panelTokenCache.byPort.set(port, found)
  return found
}

export async function health(port?: number, known?: { token: string; log: string; host?: string }): Promise<ProfileHealth> {
  if (!port) return { state: 'unknown', detail: 'no port in the machine overlay' }
  const found = known ?? panelToken(port)
  if (!found) return { state: 'stopped', detail: 'no startup log with a token for this port' }
  const host = found.host || '127.0.0.1'
  const base = `http://${host}:${port}`
  try {
    const login = await fetch(`${base}/?token=${found.token}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    })
    const cookie = (login.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ')
    const response = await fetch(`${base}/orchestrator/api/state`, {
      headers: { 'x-orchestrator-request': '1', origin: base, cookie },
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) return { state: `http ${response.status}`, detail: 'management API refused' }
    const body = (await response.json()) as any
    const h = body.health ?? {}
    return {
      state: h.runtime?.state ?? 'unknown',
      detail: h.runtime?.detail ?? '',
      setup: body.setup?.problem?.code ?? null,
      github: h.github?.state ?? null,
      feishu: h.feishu?.state ?? null,
      dingtalk: h.dingtalk?.state ?? null,
      paused: body.paused === true,
      master: body.masterId,
      running: body.load?.running ?? 0,
      errors: Object.keys(body.errors ?? {}),
    }
  } catch (error: any) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      return { state: 'starting', detail: '管理 API 响应超时（可能正在重启）' }
    }
    return { state: 'down', detail: String(error?.message ?? error) }
  }
}

export interface ManagementClient {
  base: string
  token: string
  cookie: string
  get: (path: string) => Promise<any>
}

export async function management(port?: number, logsDir = LOGS): Promise<ManagementClient | undefined> {
  const found = port ? panelToken(port, logsDir) : undefined
  if (!found || !port) return undefined
  const base = `http://${found.host || '127.0.0.1'}:${port}`
  const login = await fetch(`${base}/?token=${found.token}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  })
  const cookie = (login.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ')
  const get = async (path: string) => {
    const response = await fetch(`${base}/orchestrator/api/${path}`, {
      headers: { 'x-orchestrator-request': '1', origin: base, cookie },
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
    return response.json()
  }
  return { base, token: found.token, cookie, get }
}
