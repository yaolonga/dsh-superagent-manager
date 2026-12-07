import type { ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { posix } from 'node:path'
import type {
  DeviceFlowState,
  FeishuChatsResponse,
  FeishuProbeResponse,
  IdentityResponse,
} from '../../shared/types.js'
import { listDir } from '../infra/dsh-client.js'
import { PATHS, proxyEnv, RUNTIME_BASE_ENV, run, runWithInput } from '../infra/exec.js'
import {
  RUNTIME_HOME,
  rtExecSync,
  rtExists,
  rtReadBuffer,
  rtReadJson,
  rtReadText,
  rtRemoveFileSync,
  rtSpawn,
  rtWriteBuffer,
  rtWriteText,
} from '../infra/runtime.js'

const LARK_CONFIG_DIR = posix.join(RUNTIME_HOME, '.lark-cli-dsh-superagent')
const DINGTALK_FILE = posix.join(PATHS.dataDir, 'dingtalk.json')
const DEVICE_FLOW_TTL_MS = 15 * 60_000

let identityCache: { at: number; value: IdentityResponse | null } = { at: 0, value: null }

export function invalidateIdentity(): void {
  identityCache = { at: 0, value: null }
}

export async function identity(options: { fresh?: boolean } = {}): Promise<IdentityResponse> {
  if (!options.fresh && identityCache.value && Date.now() - identityCache.at < 30_000) {
    return identityCache.value
  }
  const value = await collectIdentity()
  if (value.github.loggedIn) identityCache = { at: Date.now(), value }
  return value
}

async function collectIdentity(): Promise<IdentityResponse> {
  const ghAgent = posix.join(PATHS.bin, 'gh-agent')
  const larkBot = posix.join(PATHS.bin, 'lark-bot')
  const larkFile = posix.join(LARK_CONFIG_DIR, 'config.json')

  const feishu = {
    configured: false,
    appId: null as string | null,
    botReady: false,
    strictMode: null as string | null,
    detail: '',
  }
  if (rtExists(larkFile)) {
    try {
      const config = JSON.parse(rtReadText(larkFile))
      feishu.appId = config.apps?.[0]?.appId ?? null
      feishu.configured = Boolean(feishu.appId)
      feishu.strictMode = config.strictMode ?? null
    } catch {
      /* unreadable config */
    }
  }

  const [ghRes, fsRes] = await Promise.all([
    rtExists(ghAgent) ? run(ghAgent, ['auth', 'status'], 30_000, proxyEnv()) : Promise.resolve(null),
    rtExists(larkBot) && feishu.configured ? run(larkBot, ['auth', 'status'], 45_000) : Promise.resolve(null),
  ])

  const github = { loggedIn: false, login: null as string | null, detail: '' }
  if (ghRes) {
    github.detail = (ghRes.stdout || ghRes.stderr).slice(0, 600)
    const account = /account (\S+)/.exec(github.detail)?.[1]
    github.loggedIn = ghRes.ok && Boolean(account)
    github.login = account ?? null
  }
  if (fsRes) {
    const text = fsRes.stdout || fsRes.stderr
    feishu.detail = text.slice(0, 800)
    feishu.botReady = /"bot"\s*:\s*\{[^}]*"status"\s*:\s*"ready"/.test(text) || /bot[^\n]*ready/i.test(text)
  }
  const dt = readDingtalkIdentity()
  const dingtalk = {
    configured: Boolean(dt?.clientId && dt?.clientSecret),
    clientId: dt?.clientId ?? null,
  }
  return { github, feishu, dingtalk }
}

export async function saveGithubToken(token: string) {
  const value = String(token ?? '').trim()
  if (!value) throw new Error('token 为空')
  const ghAgent = posix.join(PATHS.bin, 'gh-agent')
  if (!rtExists(ghAgent)) throw new Error('gh-agent 未安装')
  const login = await runWithInput(ghAgent, ['auth', 'login', '--with-token'], `${value}\n`, 60_000, proxyEnv())
  if (!login.ok) throw new Error((login.stderr || login.stdout).slice(0, 400) || 'gh 登录失败')
  const status = await run(ghAgent, ['auth', 'status'], 30_000, proxyEnv())
  invalidateIdentity()
  return { ok: status.ok, detail: (status.stdout || status.stderr).slice(0, 600) }
}

export async function checkGithubRepo(repo: string) {
  const clean = String(repo ?? '').trim()
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(clean)) {
    return { ok: false, push: false, repo: clean, detail: '仓库要写成 owner/name' }
  }
  const ghAgent = posix.join(PATHS.bin, 'gh-agent')
  if (!rtExists(ghAgent)) return { ok: false, push: false, repo: clean, detail: 'gh-agent 未安装' }
  const result = await run(ghAgent, ['api', `repos/${clean}`, '--jq', '.permissions.push'], 20_000, proxyEnv())
  const push = result.ok && result.stdout === 'true'
  const detail = push
    ? '机器人具备该仓库的写权限'
    : result.ok
      ? '机器人没有写权限（push=false），请先在 GitHub 邀请机器人为协作者并接受邀请'
      : (result.stderr || result.stdout || '无法访问该仓库').split('\n')[0].slice(0, 180)
  return { ok: push, push, repo: clean, detail }
}

export async function saveFeishuApp(appId: string, appSecret: string, brand = 'feishu') {
  const id = String(appId ?? '').trim()
  const secret = String(appSecret ?? '').trim()
  if (!/^cli_[A-Za-z0-9]+$/.test(id)) throw new Error('App ID 应以 cli_ 开头')
  if (!secret) throw new Error('App Secret 为空，无法初始化（已有配置可留空不改）')
  const larkBot = posix.join(PATHS.bin, 'lark-bot')
  if (!rtExists(larkBot)) throw new Error('lark-bot 未安装')

  const host = brand === 'lark' ? 'open.larksuite.com' : 'open.feishu.cn'
  try {
    const check = await fetch(`https://${host}/open-apis/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ app_id: id, app_secret: secret }),
      signal: AbortSignal.timeout(15_000),
    })
    const payload = (await check.json().catch(() => null)) as any
    if (payload && typeof payload.code === 'number' && payload.code !== 0) {
      throw new Error(`飞书凭证校验失败（${payload.code}）：${payload.msg ?? 'App ID 或 App Secret 无效'}`)
    }
  } catch (error: any) {
    if (error?.message?.startsWith('飞书凭证校验失败')) throw error
  }

  const larkFile = posix.join(LARK_CONFIG_DIR, 'config.json')
  if (rtExists(larkFile)) {
    try {
      rtWriteBuffer(`${larkFile}.bak`, rtReadBuffer(larkFile), 0o600)
    } catch {
      /* ignore */
    }
  }
  const secretDir = posix.join(RUNTIME_HOME, '.local', 'share', 'lark-cli')
  const secretBackup = new Map<string, Buffer>()
  if (rtExists(secretDir)) {
    for (const entry of listDir(secretDir)) {
      if (entry.isFile() && entry.name.startsWith('appsecret_') && entry.name.endsWith('.enc')) {
        try {
          secretBackup.set(entry.name, rtReadBuffer(posix.join(secretDir, entry.name)))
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
    `${secret}\n`,
    120_000,
  )
  if (!init.ok) {
    try {
      if (rtExists(`${larkFile}.bak`)) rtWriteBuffer(larkFile, rtReadBuffer(`${larkFile}.bak`), 0o600)
      for (const [file, data] of secretBackup) {
        rtWriteBuffer(posix.join(secretDir, file), data, 0o600)
      }
      const bogus = `appsecret_${id}.enc`
      if (!secretBackup.has(bogus) && rtExists(posix.join(secretDir, bogus))) {
        rtRemoveFileSync(posix.join(secretDir, bogus))
      }
    } catch {
      /* best effort */
    }
    throw new Error((init.stderr || init.stdout).slice(0, 600) || 'lark-cli config init 失败（已回滚）')
  }

  await run(larkBot, ['config', 'strict-mode', 'bot'], 30_000)
  const status = await run(larkBot, ['auth', 'status'], 60_000)
  const text = status.stdout || status.stderr
  const ready = /"bot"\s*:\s*\{[^}]*"status"\s*:\s*"ready"/.test(text) || /bot[^\n]*ready/i.test(text)
  invalidateIdentity()
  return { ok: ready, detail: text.slice(0, 900) }
}

export function readDingtalkIdentity(): { clientId: string; clientSecret: string } | null {
  const data = rtReadJson<{ clientId?: string; clientSecret?: string }>(DINGTALK_FILE)
  const clientId = String(data?.clientId ?? '').trim()
  const clientSecret = String(data?.clientSecret ?? '').trim()
  if (!clientId && !clientSecret) return null
  return { clientId, clientSecret }
}

export async function saveDingtalkApp(clientId: string, clientSecret: string) {
  const id = String(clientId ?? '').trim()
  const existing = readDingtalkIdentity()
  const secret = String(clientSecret ?? '').trim() || existing?.clientSecret || ''
  if (!id) throw new Error('Client ID（AppKey）为空')
  if (!secret) throw new Error('Client Secret（AppSecret）为空（已有配置可留空不改）')
  rtWriteText(DINGTALK_FILE, `${JSON.stringify({ clientId: id, clientSecret: secret }, null, 2)}\n`)
  invalidateIdentity()
  return { saved: true, clientId: id }
}

/* ---------- device flows ---------- */

interface ActiveFlow {
  id: string
  kind?: 'feishu'
  child: ChildProcess
  output: string
  status: 'starting' | 'pending' | 'done' | 'error'
  code: string | null
  url: string | null
  detail?: string
  exitCode?: number
  startedAt: number
  ttl?: NodeJS.Timeout
}

const deviceFlows = new Map<string, ActiveFlow>()

export const hasPendingDeviceLogin = () => [...deviceFlows.values()].some((flow) => flow.status === 'starting' || flow.status === 'pending')

export async function startGithubDeviceFlow(): Promise<DeviceFlowState> {
  const ghAgent = posix.join(PATHS.bin, 'gh-agent')
  if (!rtExists(ghAgent)) throw new Error('gh-agent 未安装')

  const id = randomBytes(6).toString('hex')
  const child = rtSpawn(ghAgent, ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'], {
    env: { ...RUNTIME_BASE_ENV, ...proxyEnv(), GH_BROWSER: 'echo', GH_PROMPT_DISABLED: '1' },
  })

  const flow: ActiveFlow = {
    id,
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
      /* gone */
    }
  }, DEVICE_FLOW_TTL_MS)
  deviceFlows.set(id, flow)

  const collect = (chunk: Buffer) => {
    flow.output = (flow.output + chunk.toString()).slice(-8000)
    const code = /\b([0-9A-Z]{4}-[0-9A-Z]{4})\b/.exec(flow.output)?.[1]
    const url = /(https:\/\/github\.com\/login\/device)/.exec(flow.output)?.[1]
    if (code) flow.code = code
    if (url) flow.url = url
    if (flow.code && flow.url && flow.status === 'starting') flow.status = 'pending'
  }
  child.stdout?.on('data', collect)
  child.stderr?.on('data', collect)
  child.stdin?.end()
  child.on('exit', async code => {
    clearTimeout(flow.ttl)
    flow.status = code === 0 ? 'done' : 'error'
    flow.exitCode = code ?? -1
    if (code === 0) {
      const status = await run(ghAgent, ['auth', 'status'], 30_000, proxyEnv())
      flow.detail = (status.stdout || status.stderr).slice(0, 800)
      invalidateIdentity()
    }
    setTimeout(() => deviceFlows.delete(id), 5 * 60_000)
  })

  const deadline = Date.now() + 30_000
  while (Date.now() < deadline && !(flow.code && flow.url)) {
    await new Promise(resolve => setTimeout(resolve, 400))
  }
  if (!flow.code) {
    flow.status = 'error'
    return { id, status: 'error', output: flow.output.slice(-1200) }
  }
  return { id, status: flow.status, code: flow.code, url: flow.url }
}

export function githubDeviceStatus(id: string): DeviceFlowState {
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

export function cancelGithubDeviceFlow(id: string) {
  const flow = deviceFlows.get(id)
  if (!flow) return { cancelled: false }
  clearTimeout(flow.ttl)
  try {
    flow.child.kill()
  } catch {
    /* gone */
  }
  deviceFlows.delete(id)
  return { cancelled: true }
}

function extractQr(text: string): string {
  const lines = text.split('\n').filter(line => /[█▀▄]/.test(line))
  return lines.length >= 5 ? lines.join('\n') : ''
}

export async function startFeishuDeviceFlow(): Promise<DeviceFlowState> {
  const larkBot = posix.join(PATHS.bin, 'lark-bot')
  if (!rtExists(larkBot)) throw new Error('lark-bot 未安装')

  const id = randomBytes(6).toString('hex')
  const child = rtSpawn(larkBot, ['config', 'init', '--new', '--force-init'], {
    env: { ...RUNTIME_BASE_ENV, ...proxyEnv(), LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1' },
  })

  const flow: ActiveFlow = {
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
      /* gone */
    }
  }, DEVICE_FLOW_TTL_MS)
  deviceFlows.set(id, flow)

  const collect = (chunk: Buffer) => {
    flow.output = (flow.output + chunk.toString()).slice(-20000)
    const page = /(https:\/\/open\.(?:feishu|lar[k]?s?)\.[a-z.]+\/\S*user_code=[A-Za-z0-9-]+)/.exec(flow.output)?.[1]
    const generic = /(https:\/\/open\.[a-z.]+\/[^\s"']+user_code=[A-Za-z0-9-]+)/.exec(flow.output)?.[1]
    const userCode = /user_code=([A-Za-z0-9-]+)/.exec(flow.output)?.[1]
    if (page || generic) flow.url = page ?? generic ?? null
    if (userCode) flow.code = userCode
    if (flow.url && flow.status === 'starting') flow.status = 'pending'
  }
  child.stdout?.on('data', collect)
  child.stderr?.on('data', collect)
  child.stdin?.end()
  child.on('exit', async exitCode => {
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
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  if (!flow.url) {
    return { id, status: flow.status, url: null, code: null, output: flow.output.slice(-1500) }
  }
  return { id, status: flow.status, url: flow.url, code: flow.code, qr: extractQr(flow.output) }
}

export function feishuDeviceStatus(id: string): DeviceFlowState {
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

export function sweepStrayFlows(): string[] {
  const killed: string[] = []
  for (const pattern of ['lark-cli config init --new', 'gh auth login --web']) {
    try {
      rtExecSync('pkill', ['-f', pattern], { timeout: 5000 })
      killed.push(pattern)
    } catch {
      /* nothing matched */
    }
  }
  return killed
}

const FEISHU_REQUIRED_SCOPES = [
  { scope: 'im:message:readonly', why: '读群历史、批量取消息、线程消息（补收依赖）' },
  { scope: 'im:message.group_msg', why: '读群里其他人的消息，不只是发给机器人的' },
  { scope: 'im:message:send_as_bot', why: '以机器人身份回复' },
  { scope: 'im:chat:readonly', why: '列群、读群信息与成员' },
  { scope: 'im:resource', why: '下载消息里的图片和文件' },
]
const FEISHU_REQUIRED_EVENTS = ['im.message.receive_v1']

const FEISHU_ERROR_HINTS: Record<number, string> = {
  230027: '机器人缺权限：到飞书开放平台「权限管理」加上 im:message:readonly 与 im:message.group_msg，再「创建版本并发布」，管理员审批后才生效',
  99991672: '应用未开通或已停用',
  230013: '机器人不在该群里：把应用加进这个群',
  99991663: '应用凭证无效：App ID / App Secret 需要重新配置',
}

export async function listFeishuChats(): Promise<FeishuChatsResponse> {
  const larkBot = posix.join(PATHS.bin, 'lark-bot')
  if (!rtExists(larkBot)) return { ok: false, chats: [], error: 'lark-bot 未安装' }
  const result = await run(larkBot, ['im', '+chat-list', '--json'], 60_000)
  const text = result.stdout || result.stderr
  let payload: any
  try {
    payload = JSON.parse(text.slice(text.indexOf('{')))
  } catch {
    return { ok: false, chats: [], error: text.slice(0, 400) || '输出不是 JSON' }
  }
  if (payload.ok === false) {
    const error = payload.error ?? {}
    return { ok: false, chats: [], error: error.message ?? 'lark-cli 调用失败', code: error.code ?? null }
  }
  const candidates = [
    payload.data?.chats,
    payload.data?.items,
    payload.items,
    payload.chats,
    payload.data,
    payload.result?.chats,
  ]
  const rawList: any[] = candidates.find(Array.isArray) ?? []
  const chats = rawList
    .map(item => ({
      chatId: item.chat_id ?? item.chatId ?? item.id ?? '',
      name: item.name ?? item.title ?? item.chat_name ?? '',
      members: item.user_count ?? item.member_count ?? null,
    }))
    .filter(item => /^oc_[A-Za-z0-9]+$/.test(item.chatId))
  return { ok: true, chats, next: payload.page_token ?? payload.data?.page_token ?? null }
}

export async function probeFeishu(): Promise<FeishuProbeResponse> {
  const larkBot = posix.join(PATHS.bin, 'lark-bot')
  if (!rtExists(larkBot)) return { ok: false, botOk: false, historyOk: false, error: 'lark-bot 未安装' }

  let appId: string | null = null
  try {
    const shown = await run(larkBot, ['config', 'show'], 30_000)
    appId = /"appId":\s*"([^"]+)"/.exec(shown.stdout || '')?.[1] ?? null
  } catch {
    /* ignore */
  }

  const listed = await run(larkBot, ['im', '+chat-list', '--json'], 60_000)
  const listedText = listed.stdout || listed.stderr
  let payload: any
  try {
    payload = JSON.parse(listedText.slice(listedText.indexOf('{')))
  } catch {
    return { ok: false, botOk: false, historyOk: false, appId, error: listedText.slice(0, 300) }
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
      requiredScopes: FEISHU_REQUIRED_SCOPES,
      requiredEvents: FEISHU_REQUIRED_EVENTS,
    }
  }
  const chats: string[] = (payload.data?.chats ?? payload.data?.items ?? payload.items ?? [])
    .map((item: any) => item.chat_id ?? item.chatId)
    .filter(Boolean)
  if (!chats.length) {
    return {
      ok: true,
      botOk: true,
      historyOk: null,
      appId,
      chats: 0,
      note: '机器人还没加入任何群',
      requiredScopes: FEISHU_REQUIRED_SCOPES,
      requiredEvents: FEISHU_REQUIRED_EVENTS,
    }
  }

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
  const probeText = probe.stdout || probe.stderr
  let history: any
  try {
    history = JSON.parse(probeText.slice(probeText.indexOf('{')))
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
