import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  CreateJobState,
  CreateJobStep,
  ExecutorKind,
  ProfileSharedVar,
  OverviewResponse,
  PlatformInfoResponse,
  ProfileDetailResponse,
  ScopeConflict,
  SharedModelsInfo,
} from '../../shared/types.js'
import {
  health,
  keyFromEnv,
  listDir,
  management,
  panelToken,
  readOverlay,
  readProfilePackage,
  readProject,
} from '../infra/dsh-client.js'
import { readDingtalkIdentity } from './identity.js'
import {
  getPanelProxyEnabled,
  isPortListening,
  LOGS,
  MODELS,
  proxyEnv,
  PATHS,
  PORT,
  PROFILES,
  PROJECTS,
  RUNTIME,
  run,
  runStreaming,
} from '../infra/exec.js'
import {
  IS_WIN_HOST,
  rtExists,
  rtMkdir,
  rtReadText,
  rtRemoveFileSync,
  rtRemoveTree,
  rtStat,
  rtWriteText,
  toHostPath,
  USES_WSL,
  WSL_INFO,
} from '../infra/runtime.js'
import { extractArchive } from './archive.js'
import {
  clearProfileModel,
  downloadPlugins,
  listDownloaded,
  specName,
  writeProfileModel,
  writeProfileProviders,
} from './catalog.js'

import { listMcps, syncProfileMcpsAndEnv } from './mcps.js'
import { ensureProfileServiceLoadsSkillsEnv, listSkills, syncProfileSkillsAndEnv } from './skills.js'
import { assertSafeClonePath, getTemplate } from './templates.js'
import { syncExecutorPrepareRuntime } from './workflow-apply.js'
import * as profileEnvironment from './profile/environment.js'
import {
  isProfileCreationPending,
  profileLifecycleController,
  recoverRuntimeProfiles,
  rememberCreatedProfile,
  withProfileCreation,
} from './profile/lifecycle/runtime.js'
import type { ProfileServiceOptions } from './profile/lifecycle/controller.js'
import type { ProfileServiceResult } from './profile/lifecycle/types.js'

export function readModels(): SharedModelsInfo {
  if (!rtExists(MODELS)) return { provider: null, model: null, providers: [] }
  const text = rtReadText(MODELS)
  const block = /- id:\s*agent-default-model[\s\S]*?(?=\n- id: |\n# |$)/.exec(text)?.[0] ?? ''
  const provider = /^\s*provider:\s*(.+)$/m.exec(block)?.[1]?.trim() ?? null
  const model = /^\s*model:\s*(.+)$/m.exec(block)?.[1]?.trim() ?? null
  const providers = [...text.matchAll(/^ {6}([a-z0-9-]+):$/gm)].map(m => m[1])
  return { provider, model, providers: [...new Set(providers)] }
}

export function writeDefaultModel(provider: string, model: string): void {
  const text = rtReadText(MODELS)
  const pattern = /(- id:\s*agent-default-model[\s\S]*?config:\s*\n)([\s\S]*?)(?=\n- id: |\n# |$)/
  if (!pattern.test(text)) throw new Error('agent-default-model block not found in models.patch.yml')
  const next = text.replace(pattern, (_match, head) => `${head}    provider: ${provider}\n    model: ${model}\n`)
  rtWriteText(MODELS, next)
}

export async function detail(name: string, _panelHost = '127.0.0.1'): Promise<ProfileDetailResponse> {
  const overlay = readOverlay(name)
  const project = readProject(name)
  const pkg = readProfilePackage(name)
  const client = overlay.port ? await management(overlay.port).catch(() => undefined) : undefined
  const result: ProfileDetailResponse = {
    name,
    alias: project.alias ?? null,
    port: overlay.port,
    feishu: overlay.feishu === true,
    dingtalk: overlay.dingtalk === true,
    panelUrl: client ? `/panel/${encodeURIComponent(name)}/?token=${client.token}` : null,
    directPanelUrl: client && overlay.port ? `http://127.0.0.1:${overlay.port}/?token=${client.token}` : null,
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
  } catch (error: any) {
    result.error = String(error?.message ?? error)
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

export async function fetchProviderModels(
  baseURL: string,
  apiKeyEnv: string,
  key: string,
  api = 'openai-completions',
) {
  const base = baseURL.replace(/\/+$/, '')
  if (!/^https?:\/\//.test(base)) throw new Error('baseURL 需要是 http(s) 地址')
  const fromEnv = key ? '' : keyFromEnv(apiKeyEnv)
  const token = key || fromEnv
  const keySource = key ? 'form' : fromEnv ? 'env.local' : 'none'
  const url = `${base}/models`

  const anthropicStyle = api === 'anthropic-messages'
  const headerSets: Record<string, string>[] = anthropicStyle
    ? [{ 'x-api-key': token, 'anthropic-version': '2023-06-01' }, { authorization: `Bearer ${token}` }]
    : [{ authorization: `Bearer ${token}` }, { 'x-api-key': token, 'anthropic-version': '2023-06-01' }]

  const attempts: string[] = []
  for (const style of headerSets) {
    const headers: Record<string, string> = { accept: 'application/json', ...style }
    if (!token) {
      delete headers.authorization
      delete headers['x-api-key']
    }
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) })
      if (response.ok) {
        const body = (await response.json()) as any
        const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : []
        const models: string[] = list
          .map((item: any) => (typeof item === 'string' ? item : (item?.id ?? item?.name)))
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
    } catch (error: any) {
      attempts.push(`${url} → ${String(error?.message ?? error).slice(0, 120)}`)
    }
  }
  return { models: [], errors: attempts, keySource, usedKey: Boolean(token) }
}

/** OS-aware platform facts: reports Windows host + WSL bridge when running on Windows. */
export async function platformInfo(): Promise<PlatformInfoResponse> {
  const inWsl = USES_WSL
  const distro = IS_WIN_HOST ? WSL_INFO.distro : (process.env.WSL_DISTRO_NAME ?? null)
  const wslReady = IS_WIN_HOST ? WSL_INFO.available : inWsl
  const nodeVersion = process.version
  const checks: { id: string; label: string; value: string; ok: boolean }[] = [
    {
      id: 'platform',
      label: '运行平台',
      value: IS_WIN_HOST
        ? `Windows 宿主机 + ${wslReady ? `WSL (${distro})` : '未安装 WSL2'}`
        : inWsl
          ? `WSL${distro ? `（${distro}）` : ''}`
          : process.platform,
      ok: wslReady || process.platform === 'linux' || process.platform === 'darwin',
    },
  ]
  if (USES_WSL) {
    checks.push({
      id: 'windows-interop',
      label: 'WSL 桥接',
      value: wslReady ? `已连接 (${distro ?? 'WSL'})` : '未检测到 WSL2',
      ok: wslReady,
    })
  }
  checks.push({ id: 'zip', label: '压缩包解压', value: '内置（纯 Node，支持 zip / tar.gz）', ok: true })
  checks.push({ id: 'node', label: 'Node', value: nodeVersion, ok: true })

  const binaries = [
    { bin: 'node', ok: rtExists(posix.join(PATHS.node, 'bin', 'node')) },
    { bin: 'dsh', ok: rtExists(posix.join(PATHS.dsh, 'bin', 'dsh')) },
    {
      bin: 'pnpm',
      ok:
        rtExists(posix.join(PATHS.dsh, 'bin', 'pnpm')) ||
        rtExists(posix.join(PATHS.dsh, 'lib', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')) ||
        rtExists(posix.join(PATHS.dsh, 'lib', 'node_modules', 'pnpm', 'bin', 'pnpm.mjs')),
    },
    { bin: 'gh', ok: rtExists(posix.join(PATHS.gh, 'bin', 'gh')) || rtExists(posix.join(PATHS.bin, 'gh')) },
    { bin: 'lark-cli', ok: rtExists(posix.join(PATHS.lark, 'bin', 'lark-cli')) },
  ]

  const steps: { id: string; title: string; done: boolean; hint: string }[] = []
  if (USES_WSL) {
    steps.push({
      id: 'wsl',
      title: 'WSL2（Windows 必需）',
      done: wslReady,
      hint: 'Windows 上通过 WSL2 运行 Linux 版 DSH 运行时',
    })
  }
  steps.push(
    {
      id: 'node',
      title: '运行时（node / pnpm / dsh / gh）',
      done: rtExists(posix.join(PATHS.dsh, 'bin', 'dsh')),
      hint: '运行 bash scripts/init.sh 安装到 toolchain/，不污染系统',
    },
    {
      id: 'lark',
      title: '飞书 CLI（可选）',
      done: rtExists(posix.join(PATHS.lark, 'bin', 'lark-cli')),
      hint: '只有启用飞书来源才需要',
    },
  )

  return {
    inWsl,
    distro,
    platform: process.platform,
    runtime: RUNTIME,
    steps,
    binaries,
    checks,
  }
}

export async function uploadPlugin(filename: string, buffer: Buffer) {
  const safe = String(filename ?? '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'plugin.tar.gz'
  const destRuntime = posix.join(PATHS.pluginStore, 'vendor', safe.replace(/\.(zip|tar\.gz|tgz)$/i, ''))
  await rtRemoveTree(destRuntime)
  const extracted = extractArchive(buffer, safe, toHostPath(destRuntime))

  const findManifest = (dir: string): string | undefined => {
    if (rtExists(posix.join(dir, 'package.json'))) return dir
    for (const entry of listDir(dir).filter(item => item.isDirectory())) {
      const nested = posix.join(dir, entry.name)
      if (rtExists(posix.join(nested, 'package.json'))) return nested
    }
    return undefined
  }
  const root = findManifest(destRuntime)
  if (!root) throw new Error('压缩包里没有找到 package.json')
  const pkg = JSON.parse(rtReadText(posix.join(root, 'package.json')))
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

function setOverlayRow(name: string, id: string, on: boolean): { enabled: boolean; changed: boolean } {
  const path = posix.join(PROJECTS, name, 'machine.patch.yml')
  if (!rtExists(path)) throw new Error(`${name} 没有 machine 覆盖层`)
  let text = rtReadText(path)
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const has = new RegExp(`- id:\\s*${escaped}`).test(text)
  let changed = false
  if (on && !has) {
    text = `${text.trimEnd()}\n- id: ${id}\n  disabled: false\n`
    rtWriteText(path, text)
    changed = true
  } else if (!on && has) {
    text = text.replace(new RegExp(`\\n- id:\\s*${escaped}[\\s\\S]*?(?=\\n- id: |\\n# |$)`), '')
    rtWriteText(path, text)
    changed = true
  }
  return { enabled: on, changed }
}

export function setFeishuRow(name: string, on: boolean): { enabled: boolean; changed: boolean } {
  return setOverlayRow(name, 'dsh-superagent-feishu', on)
}

export function setDingtalkRow(name: string, on: boolean): { enabled: boolean; changed: boolean } {
  return setOverlayRow(name, 'dsh-superagent-dingtalk', on)
}

export async function saveFeishuSyncChat(_name: string, port: number | undefined, syncChat: string) {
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
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await response.json().catch(() => ({}))) as any
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`)
  return { syncChat: value, saved: true }
}

export async function profileSource(name: string, port: number | undefined, payload?: any) {
  const client = port ? await management(port) : undefined
  if (!client) throw new Error('这个 profile 的管理 API 不可用，先启动服务')
  const project = readProject(name)

  if (!payload) {
    const view = await client.get('settings').catch(() => undefined)
    const sources = (view?.sources ?? []).map((source: any) => ({
      id: source.id,
      enabled: source.enabled,
      revision: source.revision,
    }))
    return { sources, project, reachable: Boolean(view) }
  }

  const id = String(payload.id ?? '')
  if (!id) throw new Error('缺少来源 id')
  if (id === 'feishu' && payload.value?.config) {
    const config = payload.value.config
    if (!(config.chats ?? []).length && config.otherChats !== 'mentions') {
      throw new Error('飞书来源至少要选一个群；要接收所有群的 @ 请显式开启该选项')
    }
  }
  const view = await client.get('settings')
  const entry = (view.sources ?? []).find((source: any) => source.id === id)
  if (!entry) throw new Error(`这个 profile 里没有 ${id} 来源（插件未安装或已停用）`)

  if (id === 'dingtalk' && payload.value?.enabled && payload.value?.config) {
    const config = payload.value.config
    const dt = readDingtalkIdentity()
    if (!dt?.clientId || !dt?.clientSecret) {
      throw new Error('请先在「机器人身份」页配置钉钉应用的 Client ID 和 Client Secret')
    }
    config.clientId = dt.clientId
    config.clientSecret = dt.clientSecret
    if (!(config.chats ?? []).length && config.otherChats !== 'mentions' && config.directMessages !== true) {
      throw new Error('钉钉来源至少要开启私聊、指定群或所有群的 @ 中的一项')
    }
  }

  const response = await fetch(`${client.base}/orchestrator/api/settings/source:${id}`, {
    method: 'PUT',
    headers: {
      'x-orchestrator-request': '1',
      origin: client.base,
      cookie: client.cookie,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ value: payload.value, revision: entry.revision }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await response.json().catch(() => ({}))) as any
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`)

  const next = { ...project }
  if (payload.meta) Object.assign(next, payload.meta)
  rtWriteText(posix.join(PROJECTS, name, 'project.json'), `${JSON.stringify(next, null, 2)}\n`)
  return body
}

export async function restartIdleProfiles(
  affectedOrOpts?: string[] | { affected?: string[]; onlyInheritingDefault?: boolean },
) {
  const names = listDir(PROFILES)
    .filter(e => e.isDirectory())
    .map(e => e.name)
  const shared = readModels()
  const opts = Array.isArray(affectedOrOpts)
    ? { affected: affectedOrOpts }
    : (affectedOrOpts ?? {})
  const changed = Array.isArray(opts.affected) && opts.affected.length ? opts.affected : null
  const onlyInheriting = Boolean(opts.onlyInheritingDefault)
  const restarted: string[] = []
  const skipped: { name: string; reason: string }[] = []
  for (const name of names) {
    try {
      const overlay = readOverlay(name)
      if (!overlay.port) {
        skipped.push({ name, reason: '未运行' })
        continue
      }
      const customProvider = readProject(name).model?.provider
      if (onlyInheriting && customProvider) {
        skipped.push({ name, reason: `已单独指定 ${customProvider}` })
        continue
      }
      const uses = customProvider ?? shared?.provider ?? null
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
      if (result.ok && !result.skipped) restarted.push(name)
      else skipped.push({ name, reason: result.error || (result.skipped ? result.output : '') || '重启失败' })
    } catch (error: any) {
      skipped.push({ name, reason: String(error?.message ?? error).slice(0, 80) })
    }
  }
  return { restarted, skipped }
}

export async function waitReady(name: string, timeoutMs = 90_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const state = await detail(name)
      if (state?.state?.health?.runtime?.state === 'ready') return true
    } catch {
      /* booting */
    }
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
  return false
}

export async function sourceConflicts(): Promise<ScopeConflict[]> {
  const names = listDir(PROJECTS)
    .filter(e => e.isDirectory())
    .map(e => e.name)
  const buckets: Record<'repo' | 'clone' | 'feishu-chat' | 'dingtalk-chat' | 'port', Map<string | number, string[]>> = {
    repo: new Map(),
    clone: new Map(),
    'feishu-chat': new Map(),
    'dingtalk-chat': new Map(),
    port: new Map(),
  }
  const push = (map: Map<string | number, string[]>, value: string | number | undefined | null, name: string) => {
    if (!value) return
    const list = map.get(value) ?? []
    list.push(name)
    map.set(value, list)
  }
  for (const name of names) {
    const project = readProject(name)
    push(buckets.repo, project.repo, name)
    push(buckets.clone, project.clone, name)
    push(buckets['feishu-chat'], project.feishu?.chatId, name)
    push(buckets['dingtalk-chat'], project.dingtalk?.chatId, name)
    push(buckets.port, readOverlay(name).port, name)
  }
  const out: ScopeConflict[] = []
  for (const [kind, map] of Object.entries(buckets) as [
    'repo' | 'clone' | 'feishu-chat' | 'dingtalk-chat' | 'port',
    Map<string | number, string[]>,
  ][]) {
    for (const [value, owners] of map) {
      if (owners.length > 1) out.push({ kind, value, profiles: owners })
    }
  }
  const broad = names.filter(name => readProject(name).feishu?.otherChats === 'mentions')
  if (broad.length > 1) out.push({ kind: 'feishu-broad', value: '所有群 @', profiles: broad })
  const dtBroad = names.filter(name => readProject(name).dingtalk?.otherChats === 'mentions')
  if (dtBroad.length > 1) out.push({ kind: 'dingtalk-broad', value: '钉钉所有群 @', profiles: dtBroad })
  return out
}

export async function overview(_panelHost = '127.0.0.1'): Promise<OverviewResponse> {
  const names = listDir(PROFILES)
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()
  const profiles = await Promise.all(
    names.map(async name => {
      const overlay = readOverlay(name)
      const project = readProject(name)
      const pkg = readProfilePackage(name)
      const found = panelToken(overlay.port)
      const orphan = !rtExists(posix.join(PROJECTS, name, 'project.json'))
      return {
        name,
        alias: project.alias ?? null,
        orphan,
        port: overlay.port,
        panelUrl: found ? `/panel/${encodeURIComponent(name)}/?token=${found.token}` : null,
        directPanelUrl: found && overlay.port ? `http://127.0.0.1:${overlay.port}/?token=${found.token}` : null,
        feishu: overlay.feishu === true,
        dingtalk: overlay.dingtalk === true,
        repo: project.repo ?? null,
        branch: project.branch ?? null,
        allow: project.allow ?? null,
        baseClone: project.clone ?? null,
        model: project.model ?? null,
        providers: Array.isArray(project.providers) ? project.providers : null,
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
    panelProxyEnabled: getPanelProxyEnabled(),
    models: readModels(),
    profiles,
  }
}

/* ---------- create job ---------- */

interface InternalCreateJob {
  id: string
  name: string
  status: 'running' | 'done' | 'failed'
  steps: CreateJobStep[]
  log: string
  startedAt: string
  finishedAt?: string
  error: string | null
  result: unknown
}

const createJobs = new Map<string, InternalCreateJob>()

export const hasRunningProfileCreation = () => [...createJobs.values()].some((job) => job.status === 'running')

function reportStep(job: InternalCreateJob | undefined, key: string, title: string) {
  if (!job) return
  const active = job.steps.find(step => step.status === 'active')
  if (active) active.status = 'done'
  job.steps.push({ key, title, status: 'active' })
}

export function startCreateProfile(body: any): { id: string } {
  const id = randomBytes(6).toString('hex')
  const job: InternalCreateJob = {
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
  setTimeout(() => {
    if (createJobs.size > 20) createJobs.delete(id)
  }, 30 * 60_000)
  ;(async () => {
    try {
      job.result = await createProfile(body, job)
      job.status = 'done'
      for (const step of job.steps) if (step.status !== 'failed') step.status = 'done'
    } catch (error: any) {
      job.status = 'failed'
      job.error = error?.message ?? String(error)
      const active = job.steps.find(step => step.status === 'active')
      if (active) active.status = 'failed'
    } finally {
      job.finishedAt = new Date().toISOString()
    }
  })()
  return { id }
}

export function readCreateJob(id: string): CreateJobState {
  const job = createJobs.get(id)
  if (!job) return { status: 'unknown' }
  return {
    id: job.id,
    name: job.name,
    status: job.status,
    steps: job.steps.map(step => ({ key: step.key, title: step.title, status: step.status })),
    log: job.log.slice(-6000),
    error: job.error,
    result: job.result,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt ?? null,
  }
}

function syncTemplateScripts(names: string[]): void {
  const here = dirname(fileURLToPath(import.meta.url))
  const templateDir = [
    resolve(here, '../../../templates/bin'),
    resolve(here, '../../templates/bin'),
    resolve(here, '../templates/bin'),
    resolve(process.cwd(), 'templates/bin'),
  ].find((dir) => existsSync(dir))
  if (!templateDir) return
  for (const file of names) {
    const src = resolve(templateDir, file)
    if (!existsSync(src)) continue
    const rendered = readFileSync(src, 'utf8')
      .replaceAll('\r\n', '\n')
      .replaceAll('@ROOT@', PATHS.root)
      .replaceAll('@DSH_HOME@', PATHS.dshHome)
    const dest = posix.join(PATHS.bin, file)
    if (!rtExists(dest) || rtReadText(dest) !== rendered) {
      rtWriteText(dest, rendered, 0o755)
    }
  }
}

const environmentDeps: profileEnvironment.ProfileEnvironmentDeps = {
  ensureScript: () => syncTemplateScripts(['dsh', 'prepare-profile-workspace']), serviceAction, waitReady,
}

export const getProfileSharedEnvState = profileEnvironment.getProfileSharedEnvState
export const applyWorkflowTemplateToProfile = (
  name: string, input: Parameters<typeof profileEnvironment.applyWorkflowTemplateToProfile>[1],
) => profileEnvironment.applyWorkflowTemplateToProfile(name, input, environmentDeps)
export const saveProfileSharedEnv = (
  name: string, input: Parameters<typeof profileEnvironment.saveProfileSharedEnv>[1],
) => profileEnvironment.saveProfileSharedEnv(name, input, environmentDeps)
export const saveProfileSkillsConfig = (
  name: string, input: Parameters<typeof profileEnvironment.saveProfileSkillsConfig>[1],
) => profileEnvironment.saveProfileSkillsConfig(name, input, environmentDeps)
export const saveProfileMcpsConfig = (
  name: string, input: Parameters<typeof profileEnvironment.saveProfileMcpsConfig>[1],
) => profileEnvironment.saveProfileMcpsConfig(name, input, environmentDeps)

export async function createProfile(body: any, job?: InternalCreateJob) {
  return withProfileCreation(String(body.name ?? '').trim(), () => createProfileImpl(body, job))
}

async function createProfileImpl(body: any, job?: InternalCreateJob) {
  const name = String(body.name ?? '').trim()
  const templateId = body.templateId ? String(body.templateId).trim() : null
  const selectedTemplate = templateId ? getTemplate(templateId) : null
  const executorType: ExecutorKind =
    body.executorType === 'claude-code' || body.executorType === 'codex' ? body.executorType : 'dsh'
  const selectedSkills: string[] = Array.isArray(body.skills)
    ? body.skills.map(String)
    : selectedTemplate
      ? selectedTemplate.skills
      : []
  if (selectedSkills.length) {
    const knownSkillIds = new Set(listSkills().map((s) => s.id))
    const missing = [...new Set(selectedSkills)].filter((id) => !knownSkillIds.has(id))
    if (missing.length) {
      throw new Error(`选中的技能在统一技能库中不存在：${missing.join('、')}`)
    }
  }
  const selectedMcps: string[] = Array.isArray(body.mcps)
    ? body.mcps.map(String)
    : selectedTemplate?.mcps
      ? selectedTemplate.mcps
      : []
  if (selectedMcps.length) {
    const knownMcpIds = new Set(listMcps().map((m) => m.id))
    const missingMcps = [...new Set(selectedMcps)].filter((id) => !knownMcpIds.has(id))
    if (missingMcps.length) {
      throw new Error(`选中的 MCP 服务不存在：${missingMcps.join('、')}`)
    }
  }
  const alias = String(body.alias ?? '').trim().slice(0, 60) || null
  const port = Number(body.port)
  const repo = String(body.repo ?? '').trim()
  const branch = String(body.branch ?? '').trim() || selectedTemplate?.workflow.baseBranch || 'HEAD'
  if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch.includes('..')) throw new Error('基准分支格式不合法')
  const allow = String(body.allow ?? '').trim() || repo.split('/')[0] || ''
  // dsh-superagent requires loopback (127.0.0.1); remote access is handled by manager's panel-proxy
  const bindHost = '127.0.0.1'
  const coreNames = new Set(listDownloaded(RUNTIME).filter(item => item.core).map(item => item.name))
  const plugins: string[] = (Array.isArray(body.plugins) ? body.plugins.map(String) : []).filter(
    (spec: string) => !coreNames.has(specName(spec)),
  )
  const provider = body.provider ? String(body.provider) : ''
  const model = body.model ? String(body.model) : ''
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error('profile 名只能是「小写字母开头 + 小写字母/数字/横线」')
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('端口需要 1024-65535 之间的整数')
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('仓库要写成 owner/name')
  if (rtExists(posix.join(PROFILES, name))) throw new Error(`profile ${name} 已存在`)
  reportStep(job, 'validate', '校验参数与作用域')

  const available = new Set(listDownloaded(RUNTIME).map(item => item.name))
  const missing = plugins.filter(spec => !available.has(specName(spec)))
  if (missing.length) throw new Error(`这些插件还没下载，请先在「插件 → 已下载」里添加：${missing.join('、')}`)

  const existingNames = listDir(PROJECTS)
    .filter(e => e.isDirectory())
    .map(e => e.name)
  const owners = existingNames.filter(other => readProject(other).repo === repo)
  if (owners.length) {
    throw new Error(`仓库 ${repo} 已被 ${owners.join('、')} 使用；一个仓库只能对应一个 profile`)
  }

  const customClone = String(body.clone ?? '').trim()
  let cloneDir = posix.join(PROJECTS, name, 'repo')
  if (customClone) {
    cloneDir = assertSafeClonePath(customClone)
  }

  const portOwners = existingNames.filter(other => readOverlay(other).port === port)
  if (portOwners.length) throw new Error(`端口 ${port} 已被 ${portOwners.join('、')} 使用，请换一个`)
  if (isPortListening(port)) throw new Error(`端口 ${port} 已被别的进程占用`)

  syncTemplateScripts(['dsh', 'new-project', 'configure-project.py', 'prepare-profile-workspace'])
  reportStep(job, 'new-project', 'new-project 开始执行')
  const result = await runStreaming(
    posix.join(PATHS.bin, 'new-project'),
    [name, String(port), repo, branch],
    15 * 60_000,
    { ...proxyEnv(), PLUGINS: plugins.join(' '), CLONE_DIR: cloneDir, ALLOW: allow, BIND_HOST: bindHost },
    chunk => {
      if (!job) return
      job.log = (job.log + chunk).slice(-40000)
      const section = /^==\s*(\d+)\.\s*(.+?)\s*==\s*$/gm
      let match: RegExpExecArray | null
      while ((match = section.exec(chunk)) !== null) {
        reportStep(job, `s${match[1]}`, `${match[1]}. ${match[2]}`)
      }
    },
  )
  if (!result.ok) {
    await discardProfile(name, true)
    const detail = [result.stderr, result.stdout].filter(Boolean).join('\n').slice(-1500)
    throw new Error(`new-project 失败（已回滚）：${detail}`)
  }

  reportStep(job, 'metadata', '写入 profile 元数据')
  rtMkdir(posix.join(PROJECTS, name))
  rtWriteText(
    posix.join(PROJECTS, name, 'project.json'),
    JSON.stringify(
      {
        alias,
        repo,
        branch,
        allow,
        clone: cloneDir,
        createdBy: 'profile-manager',
        plugins,
        templateId,
        executorType,
        skills: selectedSkills,
        mcps: selectedMcps,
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
    await serviceAction(name, 'restart')
  }
  const initialBaseBranch = branch === 'HEAD' ? '' : branch
  if (
    selectedTemplate ||
    selectedSkills.length ||
    selectedMcps.length ||
    (Array.isArray(body.sharedEnv) && body.sharedEnv.length) ||
    (body.skillEnv && Object.keys(body.skillEnv).length) ||
    (body.mcpEnv && Object.keys(body.mcpEnv).length) ||
    Boolean(initialBaseBranch) ||
    executorType !== 'dsh' || body.reviewGate !== undefined
  ) {
    reportStep(job, 'workflow-skills', '装配工作流模板、技能库与 MCP')
    const skillsEnvPath = posix.join(PROJECTS, name, 'skills.env')
    const prevSkillsEnv = rtExists(skillsEnvPath) ? rtReadText(skillsEnvPath) : ''
    if (selectedTemplate || selectedSkills.length || selectedMcps.length || executorType !== 'dsh' || body.reviewGate !== undefined) {
      await applyWorkflowTemplateToProfile(name, {
        templateId: selectedTemplate?.id ?? null,
        executorType,
        baseBranch: initialBaseBranch,
        branchPrefix: selectedTemplate?.workflow.branchPrefix ?? 'agent',
        linkNodeModules: Boolean(selectedTemplate?.workflow.linkNodeModules),
        reviewGate:
          body.reviewGate !== undefined
            ? Boolean(body.reviewGate)
            : Boolean(selectedTemplate?.executorDefaults.reviewGate),
      })
    }
    const sharedInput = Array.isArray(body.sharedEnv) ? (body.sharedEnv as ProfileSharedVar[]) : undefined
    const synced = await syncProfileSkillsAndEnv(name, {
      skills: selectedSkills,
      skillEnvInput: body.skillEnv && typeof body.skillEnv === 'object' ? body.skillEnv : undefined,
      skillEnvRefsInput:
        body.skillEnvRefs && typeof body.skillEnvRefs === 'object' ? body.skillEnvRefs : undefined,
      sharedEnvInput: sharedInput,
      strictDependencies: selectedSkills.length > 0,
      skipConflictIds: Array.isArray(body.skipConflictIds) ? body.skipConflictIds.map(String) : undefined,
      executorType,
      templateId,
      baseBranch: initialBaseBranch,
    })
    const mcpSynced = await syncProfileMcpsAndEnv(name, {
      mcps: selectedMcps,
      mcpEnvInput: body.mcpEnv && typeof body.mcpEnv === 'object' ? body.mcpEnv : undefined,
      mcpEnvRefsInput: body.mcpEnvRefs && typeof body.mcpEnvRefs === 'object' ? body.mcpEnvRefs : undefined,
      sharedEnvInput: sharedInput,
      executorType,
      strictDependencies: selectedMcps.length > 0,
    })
    const nextSkillsEnv = rtExists(skillsEnvPath) ? rtReadText(skillsEnvPath) : ''
    if (
      synced.envChanged ||
      mcpSynced.envChanged ||
      mcpSynced.overlayChanged ||
      mcpSynced.mcpJsonChanged ||
      nextSkillsEnv !== prevSkillsEnv
    ) {
      ensureProfileServiceLoadsSkillsEnv(name)
      const restarted = await serviceAction(name, 'restart')
      if (restarted.ok) await waitReady(name, 30_000).catch(() => {})
    }
  }
  await rememberCreatedProfile(name, profileLifecycle())
  reportStep(job, 'done', '完成')
  return { name, plugins, model: provider && model ? { provider, model } : null, output: result.stdout }
}

async function stopAndVerify(name: string, port: number | undefined): Promise<void> {
  if (!port) return
  const res = await runProfileService(name, 'stop')
  const deadline = Date.now() + 15_000
  while (isPortListening(port) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  if (isPortListening(port)) {
    throw new Error(`停止 ${name} 失败，端口 ${port} 仍在监听${res.error ? `：${res.error}` : ''}`)
  }
  if (!res.ok) {
    throw new Error(res.error || `停止 ${name} 失败`)
  }
}

export async function discardProfile(name: string, partial = false): Promise<void> {
  return profileLifecycle().remove(name, () => discardProfileFiles(name, partial), { allowIncomplete: partial })
}

async function discardProfileFiles(name: string, partial = false): Promise<void> {
  const overlay = readOverlay(name)
  if (overlay.port) {
    await stopAndVerify(name, overlay.port)
  }
  if (!partial && !overlay.port) {
    throw new Error('这台设备的 machine 覆盖层里没有端口')
  }
  for (const target of [
    posix.join(PROFILES, name),
    posix.join(PROJECTS, name),
    posix.join(PATHS.bin, `superagent-cli-${name}`),
    posix.join(PATHS.bin, `superagent-service-${name}`),
  ]) {
    try {
      await rtRemoveTree(target)
    } catch {
      if (!partial) throw new Error(`清理 ${name} 失败`)
    }
  }
}

export function pruneLogs(keep = 30): number {
  try {
    if (!rtExists(LOGS)) return 0
    const files = listDir(LOGS)
      .filter(e => e.isFile() && e.name.endsWith('.log'))
      .map(e => ({ name: e.name, at: rtStat(posix.join(LOGS, e.name)).mtimeMs }))
      .sort((a, b) => b.at - a.at)
    let removed = 0
    for (const file of files.slice(keep)) {
      rtRemoveFileSync(posix.join(LOGS, file.name))
      removed++
    }
    return removed
  } catch {
    return 0
  }
}

function syncOverlayBindHost(name: string): string {
  const path = posix.join(PROJECTS, name, 'machine.patch.yml')
  if (!rtExists(path)) return '127.0.0.1'
  const text = rtReadText(path)
  const current = readOverlay(name).host
  if (current === '127.0.0.1') return '127.0.0.1'
  const next = text.replace(
    /(- id:\s*webserver\s*\n\s*config:\s*\n\s*host:\s*)\S+/,
    '$1127.0.0.1',
  )
  if (next !== text) rtWriteText(path, next)
  return '127.0.0.1'
}

function readLatestStartupError(name: string, sinceMs: number): string | null {
  try {
    const files = listDir(LOGS)
      .filter(e => e.isFile() && e.name.includes(`-${name}-`) && e.name.endsWith('.log'))
      .map(e => ({ name: e.name, at: rtStat(posix.join(LOGS, e.name)).mtimeMs }))
      .filter(f => f.at >= sinceMs - 3000)
      .sort((a, b) => b.at - a.at)
    const latest = files[0]
    if (!latest) return null
    const text = rtReadText(posix.join(LOGS, latest.name))
    if (!/(startup failed|Error:|EADDRINUSE|EACCES|ENOENT)/i.test(text)) return null
    const lines = text
      .split('\n')
      .map(l => l.trimEnd())
      .filter(Boolean)
    const errIdx = lines.findIndex(l => /Error:|startup failed/i.test(l))
    const slice = errIdx >= 0 ? lines.slice(errIdx, errIdx + 8) : lines.slice(-8)
    return slice.join('\n').slice(0, 800)
  } catch {
    return null
  }
}

async function syncPendingExecutor(name: string, action: string): Promise<void> {
  if ((action === 'start' || action === 'restart') && readProject(name).pendingExecutorSync) {
    if (!await waitReady(name, 30_000)) throw new Error('服务未就绪，待同步的执行器配置仍保留')
    await syncExecutorPrepareRuntime(name, () => syncTemplateScripts(['dsh', 'prepare-profile-workspace']))
  }
}

let lifecycle: ReturnType<typeof profileLifecycleController> | undefined
function profileLifecycle() {
  return lifecycle ??= profileLifecycleController(runProfileService)
}

export function serviceAction(name: string, action: string, options?: ProfileServiceOptions): Promise<ProfileServiceResult> {
  if (options?.origin === 'user' && isProfileCreationPending(name)) {
    return Promise.reject(new Error('项目正在创建，请完成后再操作服务'))
  }
  return profileLifecycle().execute(name, action, options)
}

export function restoreRunningProfiles(signal: AbortSignal) {
  return recoverRuntimeProfiles(
    (identity, revision) => serviceAction(identity.profile, 'start', { origin: 'recovery', revision, signal }), signal,
  )
}

async function runProfileService(name: string, action: string, respectStop = false): Promise<ProfileServiceResult> {
  if (!['start', 'stop', 'restart', 'status'].includes(action)) throw new Error('unknown action')
  const overlay = readOverlay(name)
  if (!overlay.port) throw new Error('这台设备的 machine 覆盖层里没有端口')
  if (action === 'start' || action === 'restart') {
    syncOverlayBindHost(name)
  }
  const startedAt = Date.now()
  const dshScript = posix.join(PATHS.root, 'bundles', 'dsh-superagent', 'scripts', 'dsh-superagent')
  const baseArgs = ['--profile', name, '--url', `http://127.0.0.1:${overlay.port}`]
  if (respectStop) baseArgs.push('--respect-stop')
  // Never route local loopback health checks (http://127.0.0.1:<port>) through an inherited HTTP proxy.
  const localControlEnv: Record<string, string> = {
    HTTP_PROXY: '',
    HTTPS_PROXY: '',
    http_proxy: '',
    https_proxy: '',
    ALL_PROXY: '',
    all_proxy: '',
    NO_PROXY: '127.0.0.1,localhost,::1',
    no_proxy: '127.0.0.1,localhost,::1',
  }
  let result = await run('python3', [dshScript, ...baseArgs, action], 6 * 60_000, localControlEnv)
  let output = [result.stdout, result.stderr].filter(Boolean).join('\n').slice(-4000)

  // Guard against tmux session-teardown race during `restart`: stop() exits the last window,
  // `tmux has-session` returns true right before tmux reaps the session, and `tmux new-window` fails
  // before spawning DSH. If the port is down and no startup log error exists, run a clean `start`.
  if (!result.ok && action === 'restart' && !isPortListening(overlay.port) && !readLatestStartupError(name, startedAt)) {
    await new Promise(resolve => setTimeout(resolve, 400))
    const retry = await run('python3', [dshScript, ...baseArgs, 'start'], 6 * 60_000, localControlEnv)
    output = [output, retry.stdout, retry.stderr].filter(Boolean).join('\n').slice(-4000)
    if (retry.ok) result = retry
  }
  if (result.ok) {
    await syncPendingExecutor(name, action)
    return { action, ok: true, output }
  }

  if (action === 'start' || action === 'restart') {
    const fatal = readLatestStartupError(name, startedAt)
    if (fatal) {
      return { action, ok: false, error: fatal, output, state: 'down' }
    }
  }

  const desired = action === 'stop' ? ['down', 'stopped'] : ['ready']
  const deadline = Date.now() + 25_000
  let state = await health(overlay.port)
  while (Date.now() < deadline && !desired.includes(state.state)) {
    if (action === 'start' || action === 'restart') {
      const fatal = readLatestStartupError(name, startedAt)
      if (fatal) return { action, ok: false, error: fatal, output, state: 'down' }
    }
    await new Promise(resolve => setTimeout(resolve, 2000))
    state = await health(overlay.port)
  }
  if (desired.includes(state.state)) {
    await syncPendingExecutor(name, action)
    return { action, ok: true, output, verified: true, state: state.state }
  }
  const latestErr = action === 'stop' ? null : readLatestStartupError(name, startedAt)
  const error = latestErr || output.trim() || state.detail || `${action} 超时未就绪（当前状态：${state.state}）`
  return { action, ok: false, error, output, state: state.state }
}

export async function syncPlugins(name: string, reference?: string) {
  let specs: string[]
  let source: string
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
    specs = listDownloaded(RUNTIME).map(item => item.spec)
  }
  if (!specs.length) throw new Error(reference ? `${reference} 没有可同步的插件` : '还没有已下载的插件')
  const result = await run(posix.join(PATHS.dsh, 'bin', 'dsh'), ['plugin', '--profile', name, 'add', ...specs], 10 * 60_000)
  return { source, specs, ok: result.ok, output: (result.stdout || result.stderr).slice(-4000) }
}

export async function removeProfile(name: string, confirm: string) {
  if (confirm !== name) throw new Error('删除需要在 confirm 里原样填写 profile 名')
  if (isProfileCreationPending(name)) throw new Error('项目正在创建，请完成后再删除')
  return profileLifecycle().remove(name, () => archiveProfileFiles(name))
}

async function archiveProfileFiles(name: string) {
  const overlay = readOverlay(name)
  if (overlay.port) await stopAndVerify(name, overlay.port)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const archive = posix.join(PATHS.archive, `${name}-${stamp}`)
  rtMkdir(archive)
  for (const [source, target] of [
    [posix.join(PROJECTS, name), 'project'],
    [posix.join(PROFILES, name), 'profile'],
  ]) {
    if (!rtExists(source)) continue
    const result = await run('mv', [source, posix.join(archive, target)])
    if (!result.ok) {
      await run('cp', ['-a', source, posix.join(archive, target)])
    }
    if (rtExists(source)) await rtRemoveTree(source)
  }
  for (const wrapper of [
    posix.join(PATHS.bin, `superagent-cli-${name}`),
    posix.join(PATHS.bin, `superagent-service-${name}`),
  ]) {
    if (rtExists(wrapper)) rtRemoveFileSync(wrapper)
  }
  return { archived: archive }
}

export function saveProfileModel(name: string, provider?: string, model?: string) {
  const p = String(provider ?? '').trim()
  const m = String(model ?? '').trim()
  const project = readProject(name)
  if (!p && !m) {
    clearProfileModel(RUNTIME, name)
    rtWriteText(posix.join(PROJECTS, name, 'project.json'), `${JSON.stringify({ ...project, model: null }, null, 2)}\n`)
    return { saved: true, model: null }
  }
  if (!p || !m) throw new Error('单独指定模型时，provider 和 model 都要填')
  writeProfileModel(RUNTIME, name, p, m)
  rtWriteText(
    posix.join(PROJECTS, name, 'project.json'),
    `${JSON.stringify({ ...project, model: { provider: p, model: m } }, null, 2)}\n`,
  )
  return { saved: true, model: { provider: p, model: m } }
}

/**
 * Stores which shared providers a profile syncs and rewrites its overlay to match.
 * `providers = null` syncs all of them, including ones added later.
 */
export function saveProfileProviders(name: string, providers?: unknown) {
  const project = readProject(name)
  if (!rtExists(posix.join(PROJECTS, name, 'project.json'))) throw new Error(`profile ${name} 不存在`)
  let selected: string[] | null = null
  if (Array.isArray(providers)) {
    selected = [...new Set(providers.map(item => String(item ?? '').trim()).filter(Boolean))]
    for (const item of selected) {
      if (!/^[a-z0-9-]+$/.test(item)) throw new Error(`provider 名不合法：${item}`)
    }
  } else if (providers !== null && providers !== undefined) {
    throw new Error('providers 必须是数组或 null')
  }
  const required = project.model?.provider ?? readModels().provider
  const synced = writeProfileProviders(RUNTIME, name, selected, required)
  rtWriteText(
    posix.join(PROJECTS, name, 'project.json'),
    `${JSON.stringify({ ...project, providers: synced }, null, 2)}\n`,
  )
  return { saved: true, providers: synced }
}

/** Re-copies shared provider blocks into every profile that syncs a subset, after a shared change. */
export function refreshProfileProviders() {
  for (const entry of listDir(PROJECTS)) {
    if (!entry.isDirectory()) continue
    const project = readProject(entry.name)
    if (!Array.isArray(project.providers)) continue
    try {
      saveProfileProviders(entry.name, project.providers)
    } catch {
      /* a broken profile must not block shared provider edits */
    }
  }
}

export function saveProfileAlias(name: string, alias?: string) {
  const dir = posix.join(PROJECTS, name)
  if (!rtExists(dir)) throw new Error(`profile ${name} 不存在`)
  const value = String(alias ?? '').trim().slice(0, 60) || null
  const project = readProject(name)
  rtWriteText(posix.join(dir, 'project.json'), `${JSON.stringify({ ...project, alias: value }, null, 2)}\n`)
  return { saved: true, name, alias: value }
}

export async function pruneArchive(days = 7) {
  const maxAgeDays = Math.max(0, Number(days) || 7)
  const cutoff = Date.now() - maxAgeDays * 86_400_000
  const entries = listDir(PATHS.archive).filter(entry => entry.isDirectory())
  let removed = 0
  let kept = 0
  for (const entry of entries) {
    const full = posix.join(PATHS.archive, entry.name)
    try {
      if (rtStat(full).mtimeMs < cutoff) {
        await rtRemoveTree(full)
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
