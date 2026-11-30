import { execFile, execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractArchive } from '../archive.mjs'
import {
  DEFAULT_MARKET_INDEX,
  catalogPath,
  clearProfileModel,
  downloadPlugins,
  envHasKey,
  listDownloaded,
  readCatalog,
  readProviders,
  removeDownloaded,
  removeProvider,
  saveProvider,
  searchMarket,
  setMarketIndexes,
  setProviderKey,
  specName,
  storePath,
  validateSpec,
  writeProfileModel,
} from '../catalog.mjs'
import { runChecks, runProfileChecks } from '../checks.mjs'
import { layout, resolveRoot } from '../config.mjs'

export {
  HERE,
  RUNTIME,
  PATHS,
  DSH_HOME,
  PROFILES,
  PROJECTS,
  LOGS,
  MODELS,
  PORT,
  TOKEN,
  CHILD_ENV,
  run,
  list,
  readOverlay,
  readProject,
  readProfilePackage,
  panelToken,
  health,
  readModels,
  writeDefaultModel,
  management,
  detail,
  normalizeKey,
  keyFromEnv,
  fetchProviderModels,
  platformInfo,
  uploadPlugin,
  setFeishuRow,
  profileSource,
  restartIdleProfiles,
  overview,
  createProfile,
  discardProfile,
  pruneLogs,
  serviceAction,
  syncPlugins,
  removeProfile,
  identity,
  saveGithubToken,
  saveFeishuApp,
  waitReady,
  sourceConflicts,
  listFeishuChats,
  saveFeishuSyncChat,
  probeFeishu,
  startCreateProfile,
  readCreateJob,
  sweepStrayFlows,
  startGithubDeviceFlow,
  githubDeviceStatus,
  cancelGithubDeviceFlow,
  startFeishuDeviceFlow,
  feishuDeviceStatus,
  checkGithubRepo,
  saveProfileModel,
  saveProfileAlias,
  pruneArchive,
}

// src/core.mjs lives one level below the app directory that holds public/.
const HERE = dirname(dirname(fileURLToPath(import.meta.url)))
const RUNTIME = process.env.DSH_SA_BASE || resolveRoot()
const PATHS = layout(RUNTIME)
const DSH_HOME = PATHS.dshHome
const PROFILES = join(DSH_HOME, 'profiles')
const PROJECTS = PATHS.projects
// DSH profiles log their startup banner (with the panel token) here.
const LOGS = join(PATHS.root, 'bundles', 'dsh-superagent', '.artifacts')
const MODELS = PATHS.modelsFile
const PORT = Number(process.env.PORT || 3090)
const TOKEN = process.env.PM_TOKEN || randomBytes(18).toString('base64url')

const CHILD_ENV = {
  ...process.env,
  DSH_HOME,
  PATH: `${PATHS.bin}:${join(PATHS.node, 'bin')}:${join(PATHS.dsh, 'bin')}:/usr/local/bin:/usr/bin:/bin`,
}

const run = (cmd, args, timeout = 180_000, extraEnv = {}) =>
  new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { env: { ...CHILD_ENV, ...extraEnv }, timeout, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          code: error?.code ?? 0,
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || '').trim(),
        })
      },
    )
  })

/* ---------- reading the deployment ---------- */

const list = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

/** Reads a couple of keys out of the machine overlay without pulling in a YAML parser. */
function readOverlay(profile) {
  const path = join(PROJECTS, profile, 'machine.patch.yml')
  if (!existsSync(path)) return {}
  const text = readFileSync(path, 'utf8')
  const port = /^\s*port:\s*(\d+)/m.exec(text)?.[1]
  const stateDir = /^\s*stateDir:\s*(.+)$/m.exec(text)?.[1]?.trim()
  const feishu = /- id:\s*dsh-superagent-feishu\s*\n\s*disabled:\s*false/.test(text)
  return { port: port ? Number(port) : undefined, stateDir, feishu }
}

/** The project metadata this app writes when it provisions a profile. */
function readProject(profile) {
  const path = join(PROJECTS, profile, 'project.json')
  if (!existsSync(path)) return {}
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return {}
  }
}

function readProfilePackage(profile) {
  const path = join(PROFILES, profile, 'package.json')
  if (!existsSync(path)) return { dependencies: {}, bundles: [] }
  try {
    const pkg = JSON.parse(readFileSync(path, 'utf8'))
    return {
      dependencies: pkg.dependencies ?? {},
      bundles: pkg.dsh?.profile?.bundles ?? [],
    }
  } catch {
    return { dependencies: {}, bundles: [] }
  }
}

/** Newest startup log that carries a panel token for this port. */
/**
 * Panel token for a port, cached per directory state.
 *
 * Every call used to read every log file; overview() asked twice per profile on a
 * 30-second poll. The directory mtime changes whenever a new startup log appears, which
 * is the only event that can introduce a token, so that is the cache key.
 */
let panelTokenCache = { key: '', byPort: new Map() }

function panelToken(port) {
  if (!port || !existsSync(LOGS)) return undefined
  const key = `${statSync(LOGS).mtimeMs}:${readdirSync(LOGS).length}`
  if (panelTokenCache.key !== key) panelTokenCache = { key, byPort: new Map() }
  if (panelTokenCache.byPort.has(port)) return panelTokenCache.byPort.get(port)

  const logs = list(LOGS)
    .filter((entry) => entry.isFile() && entry.name.endsWith('.log'))
    .map((entry) => ({ name: entry.name, at: statSync(join(LOGS, entry.name)).mtimeMs }))
    .sort((a, b) => b.at - a.at)
  let found
  for (const log of logs) {
    const text = readFileSync(join(LOGS, log.name), 'utf8')
    const hit = new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=([A-Za-z0-9_-]+)`).exec(text)
    if (hit) {
      found = { token: hit[1], log: log.name }
      break
    }
  }
  panelTokenCache.byPort.set(port, found)
  return found
}

/** Health straight from the running deployment's own management API. */
async function health(port, known) {
  if (!port) return { state: 'unknown', detail: 'no port in the machine overlay' }
  const found = known ?? panelToken(port)
  if (!found) return { state: 'stopped', detail: 'no startup log with a token for this port' }
  const base = `http://127.0.0.1:${port}`
  try {
    const login = await fetch(`${base}/?token=${found.token}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    })
    const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')
    const response = await fetch(`${base}/orchestrator/api/state`, {
      headers: { 'x-orchestrator-request': '1', origin: base, cookie },
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) return { state: `http ${response.status}`, detail: 'management API refused' }
    const body = await response.json()
    const h = body.health ?? {}
    return {
      state: h.runtime?.state ?? 'unknown',
      detail: h.runtime?.detail ?? '',
      setup: body.setup?.problem?.code ?? null,
      github: h.github?.state ?? null,
      feishu: h.feishu?.state ?? null,
      paused: body.paused === true,
      master: body.masterId,
      running: body.load?.running ?? 0,
      errors: Object.keys(body.errors ?? {}),
    }
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      return { state: 'starting', detail: '管理 API 响应超时（可能正在重启）' }
    }
    return { state: 'down', detail: String(error?.message ?? error) }
  }
}

/** The shared model layer plus what each profile actually resolves to. */
function readModels() {
  if (!existsSync(MODELS)) return { provider: null, model: null, providers: [] }
  const text = readFileSync(MODELS, 'utf8')
  const block = /- id:\s*agent-default-model[\s\S]*?(?=\n- id: |\n# |$)/.exec(text)?.[0] ?? ''
  const provider = /^\s*provider:\s*(.+)$/m.exec(block)?.[1]?.trim() ?? null
  const model = /^\s*model:\s*(.+)$/m.exec(block)?.[1]?.trim() ?? null
  const providers = [...text.matchAll(/^ {6}([a-z0-9-]+):$/gm)].map((m) => m[1])
  return { provider, model, providers: [...new Set(providers)] }
}

/** Writes the default model into the shared layer, leaving the provider block alone. */
function writeDefaultModel(provider, model) {
  const text = readFileSync(MODELS, 'utf8')
  const pattern = /(- id:\s*agent-default-model[\s\S]*?config:\s*\n)([\s\S]*?)(?=\n- id: |\n# |$)/
  if (!pattern.test(text)) throw new Error('agent-default-model block not found in models.patch.yml')
  const next = text.replace(
    pattern,
    (_match, head) => `${head}    provider: ${provider}\n    model: ${model}\n`,
  )
  writeFileSync(MODELS, next)
}

/** A small client for one deployment's own management API. */
async function management(port) {
  const found = port ? panelToken(port) : undefined
  if (!found) return undefined
  const base = `http://127.0.0.1:${port}`
  const login = await fetch(`${base}/?token=${found.token}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  })
  const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')
  const get = async (path) => {
    const response = await fetch(`${base}/orchestrator/api/${path}`, {
      headers: { 'x-orchestrator-request': '1', origin: base, cookie },
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
    return response.json()
  }
  return { base, token: found.token, cookie, get }
}

/** Everything the detail pages show for one profile. */
async function detail(name) {
  const overlay = readOverlay(name)
  const project = readProject(name)
  const pkg = readProfilePackage(name)
  const client = overlay.port ? await management(overlay.port) : undefined
  const result = {
    name,
    alias: project.alias ?? null,
    port: overlay.port,
    feishu: overlay.feishu === true,
    panelUrl: client ? `http://127.0.0.1:${overlay.port}/?token=${client.token}` : null,
    repo: project.repo ?? null,
    branch: project.branch ?? null,
    allow: project.allow ?? null,
    clone: project.clone ?? null,
    model: project.model ?? null,
    dependencies: pkg.dependencies,
    bundles: pkg.bundles,
    state: null,
    settings: null,
    sources: null,
    error: null,
  }
  if (!client) {
    result.error = '这个 profile 还没有可用的面板 token（先启动一次）'
    return result
  }
  try {
    result.state = await client.get('state')
  } catch (error) {
    result.error = String(error.message ?? error)
  }
  try {
    result.settings = await client.get('settings')
  } catch {
    /* optional */
  }
  try {
    result.sources = await client.get('sources')
  } catch {
    /* optional */
  }
  return result
}

/** Keys copied out of YAML/JSON often keep a trailing comma or quotes; strip both. */
const normalizeKey = (value) =>
  String(value ?? '')
    .trim()
    .replace(/^['"]+/, '')
    .replace(/['"]+$/, '')
    .replace(/[,;]+\s*$/, '')
    .trim()

/** Reads a key from env.local when the form did not supply one. */
function keyFromEnv(name) {
  if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return ''
  const path = PATHS.envFile
  if (!existsSync(path)) return ''
  const hit = new RegExp(`^\\s*(?:export\\s+)?${name}=['"]?([^'"\\n]+)['"]?\\s*$`, 'm').exec(
    readFileSync(path, 'utf8'),
  )
  return normalizeKey(hit?.[1])
}

/**
 * Lists a provider's models by asking its own /models endpoint.
 *
 * The auth header depends on the API family: OpenAI-style endpoints take a Bearer
 * token, Anthropic-style ones take x-api-key. Rather than guess from the URL, the
 * caller's chosen api type decides, and a 401 retries once with the other style.
 */
async function fetchProviderModels(baseURL, apiKeyEnv, key, api = 'openai-completions') {
  const base = baseURL.replace(/\/+$/, '')
  if (!/^https?:\/\//.test(base)) throw new Error('baseURL 需要是 http(s) 地址')
  const fromEnv = key ? '' : keyFromEnv(apiKeyEnv)
  const token = key || fromEnv
  const keySource = key ? 'form' : fromEnv ? 'env.local' : 'none'
  const url = `${base}/models`

  const anthropicStyle = api === 'anthropic-messages'
  const headerSets = anthropicStyle
    ? [{ 'x-api-key': token, 'anthropic-version': '2023-06-01' }, { authorization: `Bearer ${token}` }]
    : [{ authorization: `Bearer ${token}` }, { 'x-api-key': token, 'anthropic-version': '2023-06-01' }]

  const attempts = []
  for (const style of headerSets) {
    const headers = { accept: 'application/json', ...style }
    if (!token) {
      delete headers.authorization
      delete headers['x-api-key']
    }
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) })
      if (response.ok) {
        const body = await response.json()
        const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : []
        const models = list
          .map((item) => (typeof item === 'string' ? item : (item?.id ?? item?.name)))
          .filter(Boolean)
        return {
          models: [...new Set(models)],
          errors: [],
          keySource,
          usedKey: Boolean(token),
          authStyle: headers.authorization ? 'bearer' : headers['x-api-key'] ? 'x-api-key' : 'none',
          retried: attempts.length > 0,
        }
      }
      attempts.push(
        `${url} → HTTP ${response.status}${response.status === 401 ? (token ? '（密钥被拒绝）' : '（没有可用密钥）') : ''}`,
      )
    } catch (error) {
      attempts.push(`${url} → ${String(error?.message ?? error).slice(0, 120)}`)
    }
  }
  return { models: [], errors: attempts, keySource, usedKey: Boolean(token) }
}

/* ---------- platform & uploads ---------- */

/** Facts the UI needs to explain what this machine can and cannot do. */
async function platformInfo() {
  const procVersion = existsSync('/proc/version') ? readFileSync('/proc/version', 'utf8') : ''
  const inWsl = /microsoft/i.test(procVersion)
  const distro = process.env.WSL_DISTRO_NAME ?? null
  const wslExe = '/mnt/c/Windows/System32/wsl.exe'
  const nodeVersion = process.version
  const checks = []
  checks.push({
    id: 'platform',
    label: '运行平台',
    value: inWsl ? `WSL${distro ? `（${distro}）` : ''}` : process.platform,
    ok: inWsl || process.platform === 'linux',
  })
  checks.push({
    id: 'windows-interop',
    label: 'Windows 互通',
    value: existsSync(wslExe) ? '可用' : '不可用',
    ok: existsSync(wslExe),
  })
  checks.push({ id: 'zip', label: '压缩包解压', value: '内置（纯 Node，支持 zip / tar.gz）', ok: true })
  checks.push({ id: 'node', label: 'Node', value: nodeVersion, ok: true })
  const installed = ['node', 'dsh', 'gh', 'lark-cli'].map((bin) => ({
    bin,
    ok: existsSync(join(PATHS.bin, bin)) || existsSync(join(PATHS.node, 'bin', bin)),
  }))
  return {
    inWsl,
    distro,
    platform: process.platform,
    runtime: RUNTIME,
    steps: [
      {
        id: 'wsl',
        title: 'WSL2（Windows 必需）',
        done: inWsl,
        hint: 'Windows 上先在 PowerShell 以管理员运行 wsl --install，重启后进入 Ubuntu',
      },
      {
        id: 'node',
        title: '运行时（node / pnpm / dsh / gh）',
        done: existsSync(join(PATHS.dsh, 'bin', 'dsh')),
        hint: '运行 bin/init 安装到 toolchain/，不污染系统',
      },
      {
        id: 'lark',
        title: '飞书 CLI（可选）',
        done: existsSync(join(PATHS.lark, 'bin', 'lark-cli')),
        hint: '只有启用飞书来源才需要',
      },
    ],
    binaries: installed,
    checks,
  }
}

/** Extracts an uploaded plugin archive (pure Node) and registers it as a downloaded plugin. */
async function uploadPlugin(filename, buffer) {
  const safe =
    String(filename ?? '')
      .replace(/[^A-Za-z0-9._-]/g, '_')
      .slice(0, 80) || 'plugin.tar.gz'
  const dest = join(PATHS.pluginStore, 'vendor', safe.replace(/\.(zip|tar\.gz|tgz)$/i, ''))
  await rm(dest, { recursive: true, force: true })
  const extracted = extractArchive(buffer, safe, dest)

  // The manifest may sit at the root or inside a single top-level directory.
  const findManifest = (dir) => {
    if (existsSync(join(dir, 'package.json'))) return dir
    for (const entry of readdirSync(dir, { withFileTypes: true }).filter((item) => item.isDirectory())) {
      const nested = join(dir, entry.name)
      if (existsSync(join(nested, 'package.json'))) return nested
    }
    return undefined
  }
  const root = findManifest(dest)
  if (!root) throw new Error('压缩包里没有找到 package.json')
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  if (!pkg.name) throw new Error('package.json 缺少 name')
  const result = await downloadPlugins(RUNTIME, [`link:${root}`], 'upload')
  return {
    ...extracted,
    name: pkg.name,
    version: pkg.version ?? 'local',
    path: root,
    isDshPlugin: Boolean(pkg.dsh),
    ...result,
  }
}

/** Adds or removes the Feishu plugin row in a profile's machine overlay. */
function setFeishuRow(name, on) {
  const path = join(PROJECTS, name, 'machine.patch.yml')
  if (!existsSync(path)) throw new Error(`${name} 没有 machine 覆盖层`)
  let text = readFileSync(path, 'utf8')
  const has = /- id:\s*dsh-superagent-feishu/.test(text)
  let changed = false
  if (on && !has) {
    text = text.trimEnd() + '\n- id: dsh-superagent-feishu\n  disabled: false\n'
    writeFileSync(path, text)
    changed = true
  } else if (!on && has) {
    text = text.replace(/\n- id:\s*dsh-superagent-feishu[\s\S]*?(?=\n- id: |\n# |$)/, '')
    writeFileSync(path, text)
    changed = true
  }
  return { enabled: on, changed }
}

/**
 * Sets the Feishu allowlist's sync chat.
 *
 * `syncChat` belongs to the Policy block (`settings.policy.sources.feishu`), not to the
 * source configuration — the source schema is strict and rejects it. Writing it there
 * makes the allowlist the members of that chat, synced at startup and on demand.
 */
async function saveFeishuSyncChat(name, port, syncChat) {
  const client = port ? await management(port) : undefined
  if (!client) throw new Error('这个 profile 的管理 API 不可用，先启动服务')
  const value = String(syncChat ?? '').trim()
  if (value && !/^oc_[A-Za-z0-9]+$/.test(value)) throw new Error('同步群要以 oc_ 开头')

  const view = await client.get('settings')
  const policy = (view.blocks ?? {}).policy
  if (!policy) throw new Error('读不到 policy 配置块')
  const next = JSON.parse(JSON.stringify(policy.value ?? {}))
  next.sources ??= {}
  next.sources.feishu = { ...(next.sources.feishu ?? {}), syncChat: value }
  if (!Array.isArray(next.sources.feishu.allowed)) next.sources.feishu.allowed = []

  const response = await fetch(`${client.base}/orchestrator/api/settings/policy`, {
    method: 'PUT',
    headers: {
      'x-orchestrator-request': '1',
      origin: client.base,
      cookie: client.cookie,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ value: next, revision: policy.revision }),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`)
  return { syncChat: value, saved: true }
}

/**
 * Reads and writes one profile's Source settings through its own management API.
 * The DSH API has no "read one block" route, so the revision comes from GET settings.
 */
async function profileSource(name, port, payload) {
  const client = port ? await management(port) : undefined
  if (!client) throw new Error('这个 profile 的管理 API 不可用，先启动服务')
  const project = readProject(name)

  if (!payload) {
    const view = await client.get('settings').catch(() => undefined)
    const sources = (view?.sources ?? []).map((source) => ({
      id: source.id,
      enabled: source.enabled,
      revision: source.revision,
    }))
    return { sources, project, reachable: Boolean(view) }
  }

  const id = String(payload.id ?? '')
  if (!id) throw new Error('缺少来源 id')
  // A Feishu source with no chat would receive nothing; require one or an explicit opt-in.
  if (id === 'feishu' && payload.value?.config) {
    const config = payload.value.config
    if (!(config.chats ?? []).length && config.otherChats !== 'mentions') {
      throw new Error('飞书来源至少要选一个群；要接收所有群的 @ 请显式开启该选项')
    }
  }
  const view = await client.get('settings')
  const entry = (view.sources ?? []).find((source) => source.id === id)
  if (!entry) throw new Error(`这个 profile 里没有 ${id} 来源（插件未安装或已停用）`)

  const response = await fetch(`${client.base}/orchestrator/api/settings/source:${id}`, {
    method: 'PUT',
    headers: {
      'x-orchestrator-request': '1',
      origin: client.base,
      cookie: client.cookie,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ value: payload.value, revision: entry.revision }),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`)

  const next = { ...project }
  if (payload.meta) Object.assign(next, payload.meta)
  writeFileSync(join(PROJECTS, name, 'project.json'), JSON.stringify(next, null, 2) + '\n')
  return body
}

/**
 * Restarts profiles that are affected by a shared provider/model change and are idle.
 * A profile that does not use the changed provider is left alone: restarting every
 * profile for an unrelated edit is surprising and interrupts work.
 */
async function restartIdleProfiles(affected) {
  const names = existsSync(PROFILES)
    ? readdirSync(PROFILES, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    : []
  const shared = readModels()
  const changed = Array.isArray(affected) && affected.length ? affected : null
  const restarted = []
  const skipped = []
  for (const name of names) {
    try {
      const overlay = readOverlay(name)
      if (!overlay.port) {
        skipped.push({ name, reason: '未运行' })
        continue
      }
      const uses = readProject(name).model?.provider ?? shared?.provider ?? null
      if (changed && uses && !changed.includes(uses)) {
        skipped.push({ name, reason: `用的是 ${uses}，与本次改动无关` })
        continue
      }
      const client = await management(overlay.port).catch(() => undefined)
      if (!client) {
        skipped.push({ name, reason: '管理 API 不可用' })
        continue
      }
      const state = await client.get('state').catch(() => undefined)
      const running = state?.load?.running ?? 0
      if (running > 0) {
        skipped.push({ name, reason: `有 ${running} 个任务在跑` })
        continue
      }
      const result = await serviceAction(name, 'restart')
      if (result.ok) restarted.push(name)
      else skipped.push({ name, reason: '重启失败' })
    } catch (error) {
      skipped.push({ name, reason: String(error?.message ?? error).slice(0, 80) })
    }
  }
  return { restarted, skipped }
}

/** Runs a command with stdin content (gh auth login --with-token needs it). */
const runWithInput = (cmd, args, input, timeout = 60_000) =>
  new Promise((resolve) => {
    const child = execFile(
      cmd,
      args,
      { env: CHILD_ENV, timeout, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({ ok: !error, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() })
      },
    )
    child.stdin?.end(input)
  })

/* ---------- bot identities ---------- */

const LARK_CONFIG_DIR = join(homedir(), '.lark-cli-dsh-superagent')

/** Current state of the two bot identities a deployment needs. */
let identityCache = { at: 0, value: null }

async function identity(options = {}) {
  // gh/lark status calls cost ~0.7s together; a short cache keeps the page snappy
  // while still showing a fresh result right after a login.
  if (!options.fresh && identityCache.value && Date.now() - identityCache.at < 30_000) {
    return identityCache.value
  }
  const value = await collectIdentity()
  if (value.github.loggedIn) identityCache = { at: Date.now(), value }
  return value
}

/** Any identity mutation invalidates the cache so the UI sees the new state at once. */
function invalidateIdentity() {
  identityCache = { at: 0, value: null }
}

async function collectIdentity() {
  const ghAgent = join(PATHS.bin, 'gh-agent')
  const github = { loggedIn: false, login: null, detail: '' }
  if (existsSync(ghAgent)) {
    const status = await run(ghAgent, ['auth', 'status'], 30_000, proxyEnv())
    github.detail = (status.stdout || status.stderr).slice(0, 600)
    const account = /account (\S+)/.exec(github.detail)?.[1]
    github.loggedIn = status.ok && Boolean(account)
    github.login = account ?? null
  }

  const larkBot = join(PATHS.bin, 'lark-bot')
  const feishu = { configured: false, appId: null, botReady: false, strictMode: null, detail: '' }
  const larkFile = join(LARK_CONFIG_DIR, 'config.json')
  if (existsSync(larkFile)) {
    try {
      const config = JSON.parse(readFileSync(larkFile, 'utf8'))
      feishu.appId = config.apps?.[0]?.appId ?? null
      feishu.configured = Boolean(feishu.appId)
      feishu.strictMode = config.strictMode ?? null
    } catch {
      /* unreadable config */
    }
  }
  if (existsSync(larkBot) && feishu.configured) {
    const status = await run(larkBot, ['auth', 'status'], 45_000)
    const text = status.stdout || status.stderr
    feishu.detail = text.slice(0, 800)
    feishu.botReady = /"bot"\s*:\s*\{[^}]*"status"\s*:\s*"ready"/.test(text) || /bot[^\n]*ready/i.test(text)
  }
  return { github, feishu }
}

/** `gh auth login --with-token` against the bot's own config directory. */
async function saveGithubToken(token) {
  const value = String(token ?? '').trim()
  if (!value) throw new Error('token 为空')
  const ghAgent = join(PATHS.bin, 'gh-agent')
  if (!existsSync(ghAgent)) throw new Error('gh-agent 未安装')
  const login = await runWithInput(ghAgent, ['auth', 'login', '--with-token'], value + '\n', 60_000)
  if (!login.ok) throw new Error((login.stderr || login.stdout).slice(0, 400) || 'gh 登录失败')
  const status = await run(ghAgent, ['auth', 'status'], 30_000, proxyEnv())
  invalidateIdentity()
  return { ok: status.ok, detail: (status.stdout || status.stderr).slice(0, 600) }
}

/**
 * Configures the Feishu bot through lark-cli itself.
 *
 * `appSecret` in the CLI config is a *reference* ({source, id}) to a secret held in the
 * OS keychain or a local file, so writing JSON by hand breaks it. The supported
 * non-interactive path is `config init` with the secret on stdin.
 */
async function saveFeishuApp(appId, appSecret, brand = 'feishu') {
  const id = String(appId ?? '').trim()
  const secret = String(appSecret ?? '').trim()
  if (!/^cli_[A-Za-z0-9]+$/.test(id)) throw new Error('App ID 应以 cli_ 开头')
  if (!secret) throw new Error('App Secret 为空，无法初始化（已有配置可留空不改）')
  const larkBot = join(PATHS.bin, 'lark-bot')
  if (!existsSync(larkBot)) throw new Error('lark-bot 未安装')

  // Validate credentials against Feishu before calling `config init --force-init`,
  // because `--force-init` deletes the previous app's encrypted secret file in
  // ~/.local/share/lark-cli/ even when validation fails.
  const host = brand === 'lark' ? 'open.larksuite.com' : 'open.feishu.cn'
  try {
    const check = await fetch(`https://${host}/open-apis/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ app_id: id, app_secret: secret }),
      signal: AbortSignal.timeout(15_000),
    })
    const payload = await check.json().catch(() => null)
    if (payload && typeof payload.code === 'number' && payload.code !== 0) {
      throw new Error(`飞书凭证校验失败（${payload.code}）：${payload.msg ?? 'App ID 或 App Secret 无效'}`)
    }
  } catch (error) {
    if (error?.message?.startsWith('飞书凭证校验失败')) throw error
    // Network unreachable: fall through to lark-cli with full backup/restore below.
  }

  const larkFile = join(LARK_CONFIG_DIR, 'config.json')
  if (existsSync(larkFile)) {
    try {
      writeFileSync(`${larkFile}.bak`, readFileSync(larkFile), { mode: 0o600 })
    } catch {
      /* ignore */
    }
  }
  const secretDir = join(homedir(), '.local', 'share', 'lark-cli')
  const secretBackup = new Map()
  if (existsSync(secretDir)) {
    for (const entry of list(secretDir)) {
      if (entry.isFile() && entry.name.startsWith('appsecret_') && entry.name.endsWith('.enc')) {
        try {
          secretBackup.set(entry.name, readFileSync(join(secretDir, entry.name)))
        } catch {
          /* ignore */
        }
      }
    }
  }

  const init = await runWithInput(
    larkBot,
    [
      'config',
      'init',
      '--app-id',
      id,
      '--app-secret-stdin',
      '--brand',
      brand === 'lark' ? 'lark' : 'feishu',
      '--force-init',
    ],
    secret + '\n',
    120_000,
  )
  if (!init.ok) {
    // config init writes/deletes secrets before it validates; restore both config.json
    // and the encrypted secret files in ~/.local/share/lark-cli/.
    try {
      if (existsSync(`${larkFile}.bak`))
        writeFileSync(larkFile, readFileSync(`${larkFile}.bak`), { mode: 0o600 })
      for (const [file, data] of secretBackup) {
        writeFileSync(join(secretDir, file), data, { mode: 0o600 })
      }
      const bogus = `appsecret_${id}.enc`
      if (!secretBackup.has(bogus) && existsSync(join(secretDir, bogus))) {
        rmSync(join(secretDir, bogus), { force: true })
      }
    } catch {
      /* best effort */
    }
    throw new Error((init.stderr || init.stdout).slice(0, 600) || 'lark-cli config init 失败（已回滚）')
  }
  // Bot-only identity is what the source expects at setup time.
  await run(larkBot, ['config', 'strict-mode', 'bot'], 30_000)

  const status = await run(larkBot, ['auth', 'status'], 60_000)
  const text = status.stdout || status.stderr
  const ready = /"bot"\s*:\s*\{[^}]*"status"\s*:\s*"ready"/.test(text) || /bot[^\n]*ready/i.test(text)
  invalidateIdentity()
  return { ok: ready, detail: text.slice(0, 900) }
}

/** Waits until the profile's management API reports the runtime ready (or gives up). */
async function waitReady(name, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const state = await detail(name)
      if (state?.state?.health?.runtime?.state === 'ready') return true
    } catch {
      /* service still booting */
    }
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  return false
}

/** Proxy env for outbound GitHub calls: WSL direct HTTPS is unreliable here. */
function proxyEnv() {
  if (process.env.HTTPS_PROXY || process.env.https_proxy) return {}
  try {
    const route = execFileSync('ip', ['route'], { encoding: 'utf8' })
    const gateway = /default via (\d+\.\d+\.\d+\.\d+)/.exec(route)?.[1]
    if (!gateway) return {}
    const proxy = `http://${gateway}:7897`
    return { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy, NO_PROXY: '127.0.0.1,localhost' }
  } catch {
    return {}
  }
}

/**
 * GitHub device-flow login: starts `gh auth login --web` in the background and reports
 * the one-time code and URL so the UI can show them as a clickable link.
 */
const deviceFlows = new Map()

const DEVICE_FLOW_TTL_MS = 15 * 60_000

async function startGithubDeviceFlow() {
  const ghAgent = join(PATHS.bin, 'gh-agent')
  if (!existsSync(ghAgent)) throw new Error('gh-agent 未安装')

  const id = randomBytes(6).toString('hex')
  const child = spawn(
    ghAgent,
    ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'],
    { env: { ...CHILD_ENV, ...proxyEnv(), GH_BROWSER: 'echo', GH_PROMPT_DISABLED: '1' } },
  )

  const flow = { id, child, output: '', status: 'starting', code: null, url: null, startedAt: Date.now() }
  flow.ttl = setTimeout(() => {
    try {
      child.kill()
    } catch {
      /* already gone */
    }
  }, DEVICE_FLOW_TTL_MS)
  deviceFlows.set(id, flow)

  const collect = (chunk) => {
    flow.output = (flow.output + chunk.toString()).slice(-8000)
    const code = /\b([0-9A-Z]{4}-[0-9A-Z]{4})\b/.exec(flow.output)?.[1]
    const url = /(https:\/\/github\.com\/login\/device)/.exec(flow.output)?.[1]
    if (code) flow.code = code
    if (url) flow.url = url
    if (flow.code && flow.url && flow.status === 'starting') flow.status = 'pending'
  }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)
  child.stdin?.end()
  child.on('exit', async (code) => {
    clearTimeout(flow.ttl)
    flow.status = code === 0 ? 'done' : 'error'
    flow.exitCode = code ?? -1
    if (code === 0) {
      const status = await run(ghAgent, ['auth', 'status'], 30_000)
      flow.detail = (status.stdout || status.stderr).slice(0, 800)
      invalidateIdentity()
    }
    // Keep the record briefly so the UI can read the final state.
    setTimeout(() => deviceFlows.delete(id), 5 * 60_000)
  })

  // Wait until gh printed the code (it needs a moment to reach GitHub through the proxy).
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline && !(flow.code && flow.url)) {
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  if (!flow.code) {
    flow.status = 'error'
    return { id, status: 'error', output: flow.output.slice(-1200) }
  }
  return { id, status: flow.status, code: flow.code, url: flow.url }
}

function githubDeviceStatus(id) {
  const flow = deviceFlows.get(id)
  if (!flow) return { status: 'unknown' }
  return {
    status: flow.status,
    code: flow.code,
    url: flow.url,
    output: flow.output.slice(-1200),
    detail: flow.detail ?? '',
  }
}

function cancelGithubDeviceFlow(id) {
  const flow = deviceFlows.get(id)
  if (!flow) return { cancelled: false }
  clearTimeout(flow.ttl)
  try {
    flow.child.kill()
  } catch {
    /* already gone */
  }
  deviceFlows.delete(id)
  return { cancelled: true }
}

/**
 * Feishu browser authorization: `lark-cli config init --new` opens a page where the user
 * logs in, creates the app and authorizes the CLI. It blocks until that completes, so it
 * runs in the background like the GitHub device flow.
 *
 * Note: this creates a *new* app. An existing app still needs its App ID + Secret pasted
 * from the Feishu console — there is no browser path that hands over an existing secret.
 */
async function startFeishuDeviceFlow() {
  const larkBot = join(PATHS.bin, 'lark-bot')
  if (!existsSync(larkBot)) throw new Error('lark-bot 未安装')

  const id = randomBytes(6).toString('hex')
  const child = spawn(larkBot, ['config', 'init', '--new', '--force-init'], {
    env: { ...CHILD_ENV, ...proxyEnv(), LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1' },
  })

  const flow = {
    id,
    kind: 'feishu',
    child,
    output: '',
    status: 'starting',
    code: null,
    url: null,
    startedAt: Date.now(),
  }
  flow.ttl = setTimeout(() => {
    try {
      child.kill()
    } catch {
      /* already gone */
    }
  }, DEVICE_FLOW_TTL_MS)
  deviceFlows.set(id, flow)

  const collect = (chunk) => {
    flow.output = (flow.output + chunk.toString()).slice(-20000)
    const page = /(https:\/\/open\.(?:feishu|lar[k]?s?)\.[a-z.]+\/\S*user_code=[A-Za-z0-9-]+)/.exec(
      flow.output,
    )?.[1]
    const generic = /(https:\/\/open\.[a-z.]+\/[^\s"']+user_code=[A-Za-z0-9-]+)/.exec(flow.output)?.[1]
    const userCode = /user_code=([A-Za-z0-9-]+)/.exec(flow.output)?.[1]
    if (page || generic) flow.url = page ?? generic
    if (userCode) flow.code = userCode
    if (flow.url && flow.status === 'starting') flow.status = 'pending'
  }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)
  child.stdin?.end()
  child.on('exit', async (exitCode) => {
    clearTimeout(flow.ttl)
    flow.exitCode = exitCode ?? -1
    if (exitCode === 0) {
      await run(larkBot, ['config', 'strict-mode', 'bot'], 30_000)
      const status = await run(larkBot, ['auth', 'status'], 60_000)
      const text = status.stdout || status.stderr
      flow.detail = text.slice(0, 900)
      flow.status = /"bot"\s*:\s*\{[^}]*"status"\s*:\s*"ready"/.test(text) ? 'done' : 'error'
      if (flow.status === 'error') flow.output = text.slice(-1200)
      invalidateIdentity()
    } else {
      flow.status = 'error'
    }
    setTimeout(() => deviceFlows.delete(id), 5 * 60_000)
  })

  const deadline = Date.now() + 45_000
  while (Date.now() < deadline && !flow.url) {
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  if (!flow.url) {
    // The QR/URL takes a moment to appear; keep the flow alive so the UI can retry.
    return { id, status: flow.status, url: null, code: null, output: flow.output.slice(-1500) }
  }
  return { id, status: flow.status, url: flow.url, code: flow.code, qr: extractQr(flow.output) }
}

/** Pulls the ASCII QR block out of the CLI output so the UI can show it verbatim. */
function extractQr(text) {
  const lines = text.split('\n').filter((line) => /[█▀▄]/.test(line))
  return lines.length >= 5 ? lines.join('\n') : ''
}

function feishuDeviceStatus(id) {
  const flow = deviceFlows.get(id)
  if (!flow) return { status: 'unknown' }
  return {
    status: flow.status,
    url: flow.url,
    code: flow.code,
    output: flow.output.slice(-1500),
    detail: flow.detail ?? '',
  }
}

/**
 * Which resources two profiles would fight over.
 *
 * The bot identities are deliberately global (one GitHub bot, one Feishu bot), so
 * isolation comes from the scope each profile owns: a repository, a Feishu chat, and a
 * clone directory. Duplicates here are the real "projects get mixed up" bug.
 */
async function sourceConflicts() {
  const names = existsSync(PROJECTS)
    ? readdirSync(PROJECTS, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    : []
  const buckets = { repo: new Map(), clone: new Map(), 'feishu-chat': new Map(), port: new Map() }
  const push = (map, value, name) => {
    if (!value) return
    if (!map.has(value)) map.set(value, [])
    map.get(value).push(name)
  }
  for (const name of names) {
    const project = readProject(name)
    push(buckets.repo, project.repo, name)
    push(buckets.clone, project.clone, name)
    push(buckets['feishu-chat'], project.feishu?.chatId, name)
    push(buckets.port, readOverlay(name).port, name)
  }
  const out = []
  for (const [kind, map] of Object.entries(buckets)) {
    for (const [value, owners] of map) {
      if (owners.length > 1) out.push({ kind, value, profiles: owners })
    }
  }
  // "Any chat @mention" cannot be expressed as one chat id, so it needs its own check:
  // two profiles with it both receive the same message.
  const broad = names.filter((name) => readProject(name).feishu?.otherChats === 'mentions')
  if (broad.length > 1) out.push({ kind: 'feishu-broad', value: '所有群 @', profiles: broad })
  return out
}

/** True when something already listens on the port (a leftover service would break setup). */
function isPortListening(port) {
  try {
    const output = execFileSync('ss', ['-ltn'], { encoding: 'utf8' })
    return new RegExp(`:${port}\\b`).test(output)
  } catch {
    return false
  }
}

/**
 * Lists the group chats the bot has joined, so the UI can offer a dropdown instead of
 * asking for an `oc_…` id. Uses lark-cli's own shortcut, which works with bot identity.
 */
async function listFeishuChats() {
  const larkBot = join(PATHS.bin, 'lark-bot')
  if (!existsSync(larkBot)) return { ok: false, chats: [], error: 'lark-bot 未安装' }
  const result = await run(larkBot, ['im', '+chat-list', '--json'], 60_000)
  const text = result.stdout || result.stderr
  let payload
  try {
    payload = JSON.parse(text.slice(text.indexOf('{')))
  } catch {
    return { ok: false, chats: [], error: text.slice(0, 400) || '输出不是 JSON' }
  }
  if (payload.ok === false) {
    const error = payload.error ?? {}
    return { ok: false, chats: [], error: error.message ?? 'lark-cli 调用失败', code: error.code ?? null }
  }
  // Shape seen from lark-cli 1.0.90: { ok: true, data: { chats: [{ chat_id, name }] } }.
  // Accept the other obvious placements too so an upgrade cannot silently empty the list.
  const candidates = [
    payload.data?.chats,
    payload.data?.items,
    payload.items,
    payload.chats,
    payload.data,
    payload.result?.chats,
  ]
  const list = candidates.find(Array.isArray) ?? []
  const chats = list
    .map((item) => ({
      chatId: item.chat_id ?? item.chatId ?? item.id ?? '',
      name: item.name ?? item.title ?? item.chat_name ?? '',
      members: item.user_count ?? item.member_count ?? null,
    }))
    .filter((item) => /^oc_[A-Za-z0-9]+$/.test(item.chatId))
  return { ok: true, chats, next: payload.page_token ?? payload.data?.page_token ?? null }
}

/**
 * Probes what the Feishu bot can actually do.
 *
 * Two capabilities matter: listing chats (identity is valid) and reading a chat's
 * history (the agent's 补收/backfill). Feishu reports the latter as 230027 when the app
 * lacks the message scopes, which is a console change we cannot make for the user.
 */
/**
 * Scopes the agent's Feishu calls actually need, derived from the bundle's own API use:
 *   GET  /open-apis/im/v1/messages            → 读群历史（补收）
 *   GET  /open-apis/im/v1/messages/mget       → 批量取消息
 *   POST /open-apis/im/v1/messages            → 回复
 *   GET  /open-apis/bot/v3/info               → 机器人身份
 *   +chat-list / +chat-members-list           → 列群、同步名单
 *   +messages-resources-download              → 下载图片/文件
 *   +threads-messages-list                    → 线程消息
 */
const FEISHU_REQUIRED_SCOPES = [
  { scope: 'im:message:readonly', why: '读群历史、批量取消息、线程消息（补收依赖）' },
  { scope: 'im:message.group_msg', why: '读群里其他人的消息，不只是发给机器人的' },
  { scope: 'im:message:send_as_bot', why: '以机器人身份回复' },
  { scope: 'im:chat:readonly', why: '列群、读群信息与成员' },
  { scope: 'im:resource', why: '下载消息里的图片和文件' },
]
const FEISHU_REQUIRED_EVENTS = ['im.message.receive_v1']

const FEISHU_ERROR_HINTS = {
  230027:
    '机器人缺权限：到飞书开放平台「权限管理」加上 im:message:readonly 与 im:message.group_msg，再「创建版本并发布」，管理员审批后才生效',
  99991672: '应用未开通或已停用',
  230013: '机器人不在该群里：把应用加进这个群',
  99991663: '应用凭证无效：App ID / App Secret 需要重新配置',
}

async function probeFeishu() {
  const larkBot = join(PATHS.bin, 'lark-bot')
  if (!existsSync(larkBot)) return { ok: false, botOk: false, historyOk: false, error: 'lark-bot 未安装' }

  let appId = null
  try {
    const shown = await run(larkBot, ['config', 'show'], 30_000)
    appId = /"appId":\s*"([^"]+)"/.exec(shown.stdout || '')?.[1] ?? null
  } catch {
    /* ignore */
  }

  const listed = await run(larkBot, ['im', '+chat-list', '--json'], 60_000)
  let payload
  try {
    payload = JSON.parse(
      (listed.stdout || listed.stderr).slice((listed.stdout || listed.stderr).indexOf('{')),
    )
  } catch {
    return {
      ok: false,
      botOk: false,
      historyOk: false,
      appId,
      error: (listed.stdout || listed.stderr).slice(0, 300),
    }
  }
  if (payload.ok === false) {
    const error = payload.error ?? {}
    return {
      ok: false,
      botOk: false,
      historyOk: false,
      appId,
      code: error.code ?? null,
      error: error.message ?? 'list chats failed',
      hint: FEISHU_ERROR_HINTS[error.code] ?? error.hint ?? '',
    }
  }
  const chats = (payload.data?.chats ?? payload.data?.items ?? payload.items ?? [])
    .map((item) => item.chat_id ?? item.chatId)
    .filter(Boolean)
  if (!chats.length)
    return { ok: true, botOk: true, historyOk: null, appId, chats: 0, note: '机器人还没加入任何群' }

  // One-message history read: the same endpoint 补收 uses.
  const probe = await run(
    larkBot,
    [
      'api',
      'GET',
      '/open-apis/im/v1/messages',
      '--params',
      JSON.stringify({ container_id_type: 'chat', container_id: chats[0], page_size: 1 }),
    ],
    60_000,
  )
  let history
  try {
    history = JSON.parse((probe.stdout || probe.stderr).slice((probe.stdout || probe.stderr).indexOf('{')))
  } catch {
    history = { ok: false }
  }
  const code = history.error?.code ?? null
  return {
    ok: Boolean(history.ok),
    botOk: true,
    historyOk: Boolean(history.ok),
    appId,
    chats: chats.length,
    code,
    error: history.error?.message ?? (history.ok ? '' : 'history read failed'),
    hint: code ? (FEISHU_ERROR_HINTS[code] ?? history.error?.hint ?? '') : '',
    requiredScopes: FEISHU_REQUIRED_SCOPES,
    requiredEvents: FEISHU_REQUIRED_EVENTS,
  }
}

/**
 * Kills interactive auth flows left behind by a previous manager run.
 *
 * `lark-cli config init --new` and `gh auth login --web` block until a human finishes in
 * the browser. If the manager restarts (or its tab closes) they survive as orphans that
 * keep touching the shared CLI config. Any such process at boot predates this run.
 */
function sweepStrayFlows() {
  const killed = []
  for (const pattern of ['lark-cli config init --new', 'gh auth login --web']) {
    try {
      execFileSync('pkill', ['-f', pattern], { stdio: 'ignore' })
      killed.push(pattern)
    } catch {
      /* nothing matched, which is the normal case */
    }
  }
  return killed
}

async function overview() {
  const names = list(PROFILES)
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  // Health checks are independent HTTP calls: run them together instead of one by one.
  const profiles = await Promise.all(
    names.map(async (name) => {
      const overlay = readOverlay(name)
      const project = readProject(name)
      const pkg = readProfilePackage(name)
      const found = panelToken(overlay.port)
      // A profile dir without project.json is a half-deleted leftover, not a deployment.
      const orphan = !existsSync(join(PROJECTS, name, 'project.json'))
      return {
        name,
        alias: project.alias ?? null,
        orphan,
        port: overlay.port,
        panelUrl: found ? `http://127.0.0.1:${overlay.port}/?token=${found.token}` : null,
        feishu: overlay.feishu === true,
        repo: project.repo ?? null,
        branch: project.branch ?? null,
        allow: project.allow ?? null,
        baseClone: project.clone ?? null,
        model: project.model ?? null,
        plugins: Object.keys(pkg.dependencies).length,
        bundles: pkg.bundles.length,
        health: orphan
          ? { state: 'orphan', detail: '缺少 project.json：像是删除只完成了一半，删掉它重新创建即可' }
          : await health(overlay.port, found),
      }
    }),
  )
  return {
    runtime: RUNTIME,
    port: PORT,
    models: readModels(),
    profiles,
  }
}

/* ---------- actions ---------- */

/** Runs a command and streams its output chunks, so long steps can report progress. */
function runStreaming(command, args, timeoutMs, extraEnv, onChunk) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { env: { ...CHILD_ENV, ...extraEnv } })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try {
        child.kill('SIGTERM')
      } catch {
        /* gone */
      }
      resolve({
        ok: false,
        code: -1,
        stdout,
        stderr: `${stderr}\n[超时 ${Math.round(timeoutMs / 60000)} 分钟]`,
      })
    }, timeoutMs)
    const collect = (chunk) => {
      const text = chunk.toString()
      stdout += text
      onChunk?.(text)
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString()
      stderr += text
      onChunk?.(text)
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ ok: false, code: -1, stdout, stderr: String(error?.message ?? error) })
    })
    child.on('exit', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ ok: code === 0, code: code ?? -1, stdout, stderr })
    })
  })
}

/**
 * Creation runs as a background job so the UI can watch each step instead of staring at
 * a disabled button for minutes. Steps come from new-project's own "== N. title =="
 * section headers, which keeps the two in sync without a second progress model.
 */
const createJobs = new Map()

function startCreateProfile(body) {
  const id = randomBytes(6).toString('hex')
  const job = {
    id,
    name: String(body.name ?? ''),
    status: 'running',
    steps: [],
    log: '',
    startedAt: new Date().toISOString(),
    error: null,
    result: null,
  }
  createJobs.set(id, job)
  // Keep the registry small; finished jobs are only interesting for a few minutes.
  setTimeout(() => {
    if (createJobs.size > 20) createJobs.delete(id)
  }, 30 * 60_000)
  ;(async () => {
    try {
      job.result = await createProfile(body, job)
      job.status = 'done'
      job.steps.forEach((step) => {
        if (step.status !== 'failed') step.status = 'done'
      })
    } catch (error) {
      job.status = 'failed'
      job.error = error.message
      const active = job.steps.find((step) => step.status === 'active')
      if (active) active.status = 'failed'
    } finally {
      job.finishedAt = new Date().toISOString()
    }
  })()
  return { id }
}

function readCreateJob(id) {
  const job = createJobs.get(id)
  if (!job) return { status: 'unknown' }
  return {
    id: job.id,
    name: job.name,
    status: job.status,
    steps: job.steps.map((step) => ({ key: step.key, title: step.title, status: step.status })),
    log: job.log.slice(-6000),
    error: job.error,
    result: job.result,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt ?? null,
  }
}

/** Records one progress step on a job (no-op when creation is not being watched). */
function reportStep(job, key, title) {
  if (!job) return
  const active = job.steps.find((step) => step.status === 'active')
  if (active) active.status = 'done'
  job.steps.push({ key, title, status: 'active' })
}

async function createProfile(body, job) {
  const name = String(body.name ?? '').trim()
  const alias =
    String(body.alias ?? '')
      .trim()
      .slice(0, 60) || null
  const port = Number(body.port)
  const repo = String(body.repo ?? '').trim()
  const branch = String(body.branch ?? '').trim() || 'HEAD'
  const allow = String(body.allow ?? '').trim() || repo.split('/')[0] || ''
  // Core entries (the bundle) are installed by new-project itself; never pass them twice.
  const coreNames = new Set(
    listDownloaded(RUNTIME)
      .filter((item) => item.core)
      .map((item) => item.name),
  )
  const plugins = (Array.isArray(body.plugins) ? body.plugins.map(String) : []).filter(
    (spec) => !coreNames.has(specName(spec)),
  )
  const provider = body.provider ? String(body.provider) : ''
  const model = body.model ? String(body.model) : ''
  if (!/^[a-z][a-z0-9-]*$/.test(name))
    throw new Error('profile 名只能是「小写字母开头 + 小写字母/数字/横线」')
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error('端口需要 1024-65535 之间的整数')
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('仓库要写成 owner/name')
  if (existsSync(join(PROFILES, name))) throw new Error(`profile ${name} 已存在`)
  reportStep(job, 'validate', '校验参数与作用域')

  // Only plugins that are already in the local store may be installed into a profile.
  const available = new Set(listDownloaded(RUNTIME).map((item) => item.name))
  const missing = plugins.filter((spec) => !available.has(specName(spec)))
  if (missing.length)
    throw new Error(`这些插件还没下载，请先在「插件 → 已下载」里添加：${missing.join('、')}`)

  // The bot identity is global, so the repository is what keeps two profiles apart.
  const owners = (
    existsSync(PROJECTS)
      ? readdirSync(PROJECTS, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
      : []
  ).filter((other) => readProject(other).repo === repo)
  if (owners.length) {
    throw new Error(`仓库 ${repo} 已被 ${owners.join('、')} 使用；一个仓库只能对应一个 profile`)
  }

  // One clone per profile inside the manager's own project directory by default,
  // so removing a profile archives its clone cleanly instead of leaving leftovers in ~/src.
  const customClone = String(body.clone ?? '').trim()
  let cloneDir = join(PROJECTS, name, 'repo')
  if (customClone) {
    if (!customClone.startsWith('/') || customClone.includes('..')) {
      throw new Error('本地仓库目录必须是以 / 开头的绝对路径且不能包含 ..')
    }
    cloneDir = customClone
  }

  // The port is part of the scope too: two profiles on one port must never happen.
  const existingNames = existsSync(PROJECTS)
    ? readdirSync(PROJECTS, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    : []
  const portOwners = existingNames.filter((other) => readOverlay(other).port === port)
  if (portOwners.length) throw new Error(`端口 ${port} 已被 ${portOwners.join('、')} 使用，请换一个`)
  if (isPortListening(port)) throw new Error(`端口 ${port} 已被别的进程占用`)

  reportStep(job, 'new-project', 'new-project 开始执行')
  const result = await runStreaming(
    join(PATHS.bin, 'new-project'),
    [name, String(port), repo, branch],
    15 * 60_000,
    { PLUGINS: plugins.join(' '), CLONE_DIR: cloneDir, ALLOW: allow },
    (chunk) => {
      if (!job) return
      job.log = (job.log + chunk).slice(-40000)
      const section = /^==\s*(\d+)\.\s*(.+?)\s*==\s*$/gm
      let match
      while ((match = section.exec(chunk)) !== null) {
        reportStep(job, `s${match[1]}`, `${match[1]}. ${match[2]}`)
      }
    },
  )
  if (!result.ok) {
    // Roll back: a half-provisioned profile would otherwise linger in the UI forever.
    await discardProfile(name)
    throw new Error(`new-project 失败（已回滚）：${(result.stderr || result.stdout).slice(-1500)}`)
  }

  // Metadata for this app, the allowlist choice, and an optional per-profile model.
  reportStep(job, 'metadata', '写入 profile 元数据')
  mkdirSync(join(PROJECTS, name), { recursive: true })
  writeFileSync(
    join(PROJECTS, name, 'project.json'),
    JSON.stringify(
      {
        alias,
        repo,
        branch,
        allow,
        clone: cloneDir,
        createdBy: 'profile-manager',
        plugins,
        model: provider && model ? { provider, model } : null,
        createdAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  )
  if (provider && model) {
    reportStep(job, 'model', `应用模型 ${provider} / ${model}`)
    writeProfileModel(RUNTIME, name, provider, model)
    // The overlay was written after the first start, so restart to apply it.
    await serviceAction(name, 'restart')
  }
  reportStep(job, 'done', '完成')
  return { name, plugins, model: provider && model ? { provider, model } : null, output: result.stdout }
}

/** Deletes a profile that never finished provisioning (no archive: it has no value). */
async function discardProfile(name) {
  try {
    const overlay = readOverlay(name)
    if (overlay.port) {
      run(
        'python3',
        [
          join(PATHS.root, 'bundles', 'dsh-superagent', 'scripts', 'dsh-superagent'),
          '--profile',
          name,
          '--url',
          `http://127.0.0.1:${overlay.port}`,
          'stop',
        ],
        60_000,
      ).catch(() => {})
    }
  } catch {
    /* overlay may not exist yet */
  }
  for (const target of [
    join(PROFILES, name),
    join(PROJECTS, name),
    join(PATHS.bin, `superagent-cli-${name}`),
    join(PATHS.bin, `superagent-service-${name}`),
  ]) {
    try {
      await rm(target, { recursive: true, force: true })
    } catch {
      /* best effort */
    }
  }
}

/** Keeps the newest N startup logs; DSH never prunes them and they grow without bound. */
function pruneLogs(keep = 30) {
  try {
    if (!existsSync(LOGS)) return 0
    const files = readdirSync(LOGS)
      .filter((name) => name.endsWith('.log'))
      .map((name) => ({ name, at: statSync(join(LOGS, name)).mtimeMs }))
      .sort((a, b) => b.at - a.at)
    let removed = 0
    for (const file of files.slice(keep)) {
      try {
        rmSync(join(LOGS, file.name), { force: true })
        removed++
      } catch {
        /* ignore */
      }
    }
    return removed
  } catch {
    return 0
  }
}

async function serviceAction(name, action) {
  if (!['start', 'stop', 'restart', 'status'].includes(action)) throw new Error('unknown action')
  const overlay = readOverlay(name)
  if (!overlay.port) throw new Error('这台设备的 machine 覆盖层里没有端口')
  const result = await run(
    'python3',
    [
      join(PATHS.root, 'bundles', 'dsh-superagent', 'scripts', 'dsh-superagent'),
      '--profile',
      name,
      '--url',
      `http://127.0.0.1:${overlay.port}`,
      action,
    ],
    6 * 60_000,
  )
  const output = (result.stdout || result.stderr).slice(-4000)
  if (result.ok) return { action, ok: true, output }

  // The script reports non-zero for start/restart/status even when it worked (it exits
  // with the readiness probe's code). Trust the deployment's own health over the code —
  // but wait for it to settle, because a concurrent restart leaves it briefly "starting".
  const desired = action === 'stop' ? ['down', 'stopped'] : ['ready']
  const deadline = Date.now() + 45_000
  let state = await health(overlay.port)
  while (Date.now() < deadline && !desired.includes(state.state)) {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    state = await health(overlay.port)
  }
  if (desired.includes(state.state)) {
    return { action, ok: true, output, verified: true, state: state.state }
  }
  return { action, ok: false, output, state: state.state }
}

async function syncPlugins(name, reference) {
  // Default: install the whole downloaded library; a reference profile still works.
  let specs
  let source
  if (reference) {
    const ref = readProfilePackage(reference)
    source = reference
    specs = Object.entries(ref.dependencies)
      .filter(([dep]) => dep !== 'dsh-superagent')
      .map(([dep, version]) =>
        String(version).startsWith('link:') ? `link:${String(version).slice(5)}` : `${dep}@${version}`,
      )
  } else {
    source = 'downloaded'
    specs = listDownloaded(RUNTIME).map((item) => item.spec)
  }
  if (!specs.length) throw new Error(reference ? `${reference} 没有可同步的插件` : '还没有已下载的插件')
  const result = await run(
    join(PATHS.dsh, 'bin', 'dsh'),
    ['plugin', '--profile', name, 'add', ...specs],
    10 * 60_000,
  )
  return { source, specs, ok: result.ok, output: (result.stdout || result.stderr).slice(-4000) }
}

async function removeProfile(name, confirm) {
  if (confirm !== name) throw new Error('删除需要在 confirm 里原样填写 profile 名')
  // No profile is special any more: every one of them can be archived and removed.
  const overlay = readOverlay(name)
  if (overlay.port) await serviceAction(name, 'stop')
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const archive = join(PATHS.archive, `${name}-${stamp}`)
  mkdirSync(archive, { recursive: true })
  // Distinct targets: two `mv` into the same name would nest one inside the other.
  for (const [source, target] of [
    [join(PROJECTS, name), 'project'],
    [join(PROFILES, name), 'profile'],
  ]) {
    if (!existsSync(source)) continue
    const result = await run('mv', [source, join(archive, target)])
    if (!result.ok) {
      // Cross-device or busy: fall back to a recursive copy-and-remove.
      await run('cp', ['-a', source, join(archive, target)])
    }
    // Async delete: a profile directory holds tens of thousands of files and a
    // synchronous recursive remove would freeze the server (the UI stops loading).
    if (existsSync(source)) await rm(source, { recursive: true, force: true })
  }
  for (const wrapper of [
    join(PATHS.bin, `superagent-cli-${name}`),
    join(PATHS.bin, `superagent-service-${name}`),
  ]) {
    if (existsSync(wrapper)) rmSync(wrapper, { force: true })
  }
  return { archived: archive }
}

/** Checks whether the bot GitHub account has push permission on owner/repo. */
async function checkGithubRepo(repo) {
  const clean = String(repo ?? '').trim()
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(clean)) {
    return { ok: false, push: false, repo: clean, detail: '仓库要写成 owner/name' }
  }
  const ghAgent = join(PATHS.bin, 'gh-agent')
  if (!existsSync(ghAgent)) return { ok: false, push: false, repo: clean, detail: 'gh-agent 未安装' }
  const result = await run(
    ghAgent,
    ['api', `repos/${clean}`, '--jq', '.permissions.push'],
    20_000,
    proxyEnv(),
  )
  const push = result.ok && result.stdout === 'true'
  const detail = push
    ? '机器人具备该仓库的写权限'
    : result.ok
      ? '机器人没有写权限（push=false），请先在 GitHub 邀请机器人为协作者并接受邀请'
      : (result.stderr || result.stdout || '无法访问该仓库').split('\n')[0].slice(0, 180)
  return { ok: push, push, repo: clean, detail }
}

/** Updates or clears one profile's per-profile model override (requires restart to apply). */
function saveProfileModel(name, provider, model) {
  const p = String(provider ?? '').trim()
  const m = String(model ?? '').trim()
  const project = readProject(name)
  if (!p && !m) {
    clearProfileModel(RUNTIME, name)
    writeFileSync(
      join(PROJECTS, name, 'project.json'),
      JSON.stringify({ ...project, model: null }, null, 2) + '\n',
    )
    return { saved: true, model: null }
  }
  if (!p || !m) throw new Error('单独指定模型时，provider 和 model 都要填')
  writeProfileModel(RUNTIME, name, p, m)
  writeFileSync(
    join(PROJECTS, name, 'project.json'),
    JSON.stringify({ ...project, model: { provider: p, model: m } }, null, 2) + '\n',
  )
  return { saved: true, model: { provider: p, model: m } }
}

/** Updates or clears a profile's display alias (no restart needed). */
function saveProfileAlias(name, alias) {
  const dir = join(PROJECTS, name)
  if (!existsSync(dir)) throw new Error(`profile ${name} 不存在`)
  const value =
    String(alias ?? '')
      .trim()
      .slice(0, 60) || null
  const project = readProject(name)
  writeFileSync(join(dir, 'project.json'), JSON.stringify({ ...project, alias: value }, null, 2) + '\n')
  return { saved: true, name, alias: value }
}

/** Removes archived profile snapshots older than `days` days (async, non-blocking). */
async function pruneArchive(days = 7) {
  const maxAgeDays = Math.max(0, Number(days) || 7)
  const cutoff = Date.now() - maxAgeDays * 86_400_000
  const entries = list(PATHS.archive).filter((entry) => entry.isDirectory())
  let removed = 0
  let kept = 0
  for (const entry of entries) {
    const full = join(PATHS.archive, entry.name)
    try {
      if (statSync(full).mtimeMs < cutoff) {
        await rm(full, { recursive: true, force: true })
        removed++
      } else {
        kept++
      }
    } catch {
      kept++
    }
  }
  return { removed, kept, days: maxAgeDays }
}
