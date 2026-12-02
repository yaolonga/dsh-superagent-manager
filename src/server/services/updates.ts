import { existsSync, readFileSync } from 'node:fs'
import { dirname, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  GitHubReleaseInfo,
  SuperagentApplyResult,
  SuperagentUpdateState,
  UpdateTargetState,
  UpdatesResponse,
} from '../../shared/types.js'
import { readJson } from '../infra/dsh-client.js'
import { PATHS, getProxyConfig, proxyEnv, run } from '../infra/exec.js'
import { rtExists, rtReadJson, rtWriteText } from '../infra/runtime.js'
import { overview } from './profile.js'

const CACHE_TTL_MS = 10 * 60 * 1000
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const TAG_RE = /^[A-Za-z0-9._/-]+$/

export const DEFAULT_MANAGER_REPO = 'yaolonga/dsh-superagent-manager'
export const DEFAULT_SUPERAGENT_REPO = 'yaolonga/dsh-superagent-prototype'
export const DEFAULT_SUPERAGENT_BRANCH = 'master'

let superagentOpInFlight = false

interface UpdateConfig {
  managerRepo?: string | null
  superagentRepo?: string | null
  superagentBranch?: string | null
}

interface UpdateStateRecord {
  previousCommit: string | null
  previousTag: string | null
  currentCommit: string | null
  currentTag: string | null
  updatedAt: string
}

let cachedResponse: { at: number; data: UpdatesResponse } | null = null

const BUNDLE_DIR = posix.join(PATHS.root, 'bundles', 'dsh-superagent')
const UPDATE_STATE_FILE = posix.join(PATHS.state, 'superagent-update.json')

function readManagerPackage(): { version: string; repo: string | null } {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [resolve(here, '../../package.json'), resolve(here, '../../../package.json')]
  for (const file of candidates) {
    if (!existsSync(file)) continue
    try {
      const pkg = JSON.parse(readFileSync(file, 'utf8'))
      const rawRepo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
      return {
        version: String(pkg.version || '0.0.0'),
        repo: parseGithubRepo(rawRepo),
      }
    } catch {
      /* try next */
    }
  }
  return { version: '0.0.0', repo: null }
}

export function parseGithubRepo(input: string | null | undefined): string | null {
  if (!input) return null
  const trimmed = input.trim().replace(/\.git$/, '')
  if (REPO_RE.test(trimmed)) return trimmed
  const match = /github\.com[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/.exec(trimmed)
  return match ? match[1] : null
}

function readUpdateConfig(): UpdateConfig {
  const config = readJson<any>(PATHS.configFile) ?? {}
  const rawBranch = typeof config.updates?.superagentBranch === 'string' ? config.updates.superagentBranch.trim() : ''
  return {
    managerRepo: parseGithubRepo(config.updates?.managerRepo),
    superagentRepo: parseGithubRepo(config.updates?.superagentRepo),
    superagentBranch: rawBranch && TAG_RE.test(rawBranch) ? rawBranch : null,
  }
}

export function saveUpdateConfig(input: UpdateConfig): UpdateConfig {
  const config = readJson<any>(PATHS.configFile) ?? {
    version: 1,
    port: 3090,
    dshHome: null,
    market: { indexes: ['https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json'] },
    managedProfiles: [],
  }
  const managerRepo = input.managerRepo ? parseGithubRepo(input.managerRepo) : null
  const superagentRepo = input.superagentRepo ? parseGithubRepo(input.superagentRepo) : null
  const rawBranch = typeof input.superagentBranch === 'string' ? input.superagentBranch.trim() : ''
  if (input.managerRepo && !managerRepo) throw new Error('管理台更新源格式应为 owner/repo')
  if (input.superagentRepo && !superagentRepo) throw new Error('DSH SuperAgent 插件更新源格式应为 owner/repo')
  if (rawBranch && !TAG_RE.test(rawBranch)) throw new Error('分支名格式不合法')
  config.updates = {
    ...(config.updates ?? {}),
    managerRepo,
    superagentRepo,
    superagentBranch: rawBranch || null,
  }
  config.updatedAt = new Date().toISOString()
  rtWriteText(PATHS.configFile, `${JSON.stringify(config, null, 2)}\n`)
  cachedResponse = null
  return config.updates
}

function parseSemver(raw: string): [number, number, number, string] | null {
  const cleaned = raw.trim().replace(/^v/i, '')
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(cleaned)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] ?? '']
}

/** Returns > 0 if a > b, < 0 if a < b, 0 if equal. */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return a.replace(/^v/i, '') === b.replace(/^v/i, '') ? 0 : 1
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return (pa[i] as number) - (pb[i] as number)
  }
  if (!pa[3] && pb[3]) return 1
  if (pa[3] && !pb[3]) return -1
  return pa[3].localeCompare(pb[3])
}

function isDshCompatible(installed: string | null, range: string | null): boolean {
  if (!installed || !range) return true
  const v = installed.replace(/^v/i, '')
  const r = range.trim()
  if (r.startsWith('^0.2.1')) return v.startsWith('0.2.1')
  const caret = /^\^(\d+)\.(\d+)\.(\d+)/.exec(r)
  if (caret) {
    const pv = parseSemver(v)
    if (!pv) return true
    const [maj, min] = [Number(caret[1]), Number(caret[2])]
    if (maj === 0) return pv[0] === 0 && pv[1] === min && compareSemver(v, r.slice(1)) >= 0
    return pv[0] === maj && compareSemver(v, r.slice(1)) >= 0
  }
  return true
}

function toReleaseInfo(repo: string, data: any): GitHubReleaseInfo {
  return {
    tag: String(data.tag_name || ''),
    name: String(data.name || data.tag_name || ''),
    url: String(data.html_url || `https://github.com/${repo}/releases`),
    publishedAt: data.published_at ? String(data.published_at) : null,
    body: String(data.body || '').trim(),
    prerelease: Boolean(data.prerelease),
  }
}

async function fetchReleases(
  repo: string,
): Promise<{ latest: GitHubReleaseInfo | null; releases: GitHubReleaseInfo[]; error: string | null }> {
  const url = `https://api.github.com/repos/${repo}/releases?per_page=10`
  const parseList = (
    raw: any,
  ): { latest: GitHubReleaseInfo | null; releases: GitHubReleaseInfo[]; error: string | null } => {
    if (!Array.isArray(raw)) return { latest: null, releases: [], error: '解析 GitHub Release 列表失败' }
    const releases = raw
      .filter((item) => item && !item.draft && item.tag_name)
      .map((item) => toReleaseInfo(repo, item))
    if (!releases.length) {
      return { latest: null, releases: [], error: '该仓库尚无已发布的 GitHub Release' }
    }
    const latest = releases.find((r) => !r.prerelease) ?? releases[0] ?? null
    return { latest, releases, error: null }
  }

  const proxy = getProxyConfig().effective
  if (proxy) {
    const curlRes = await run(
      'curl',
      [
        '-sS',
        '-w',
        '\n%{http_code}',
        '--max-time',
        '12',
        '-x',
        proxy,
        '-H',
        'Accept: application/vnd.github+json',
        '-H',
        'User-Agent: dsh-superagent-manager',
        url,
      ],
      16_000,
    )
    if (curlRes.ok && curlRes.stdout) {
      const idx = curlRes.stdout.lastIndexOf('\n')
      const code = idx >= 0 ? curlRes.stdout.slice(idx + 1).trim() : ''
      const body = idx >= 0 ? curlRes.stdout.slice(0, idx) : curlRes.stdout
      if (code === '200') {
        try {
          return parseList(JSON.parse(body))
        } catch {
          /* fall through to gh-agent */
        }
      }
    }
  } else {
    try {
      const res = await fetch(url, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'dsh-superagent-manager',
        },
        signal: AbortSignal.timeout(8_000),
      })
      if (res.status === 404) {
        return { latest: null, releases: [], error: '仓库不存在或无访问权限' }
      }
      if (res.ok) {
        return parseList(await res.json())
      }
    } catch {
      /* fall back to gh-agent */
    }
  }

  // Fallback via gh-agent (authenticated + WSL proxy aware, higher rate limit & works for private repos).
  const ghRes = await run(
    posix.join(PATHS.bin, 'gh-agent'),
    ['api', `repos/${repo}/releases?per_page=10`],
    15_000,
    proxyEnv(),
  )
  if (ghRes.ok && ghRes.stdout) {
    try {
      return parseList(JSON.parse(ghRes.stdout))
    } catch {
      return { latest: null, releases: [], error: '解析 GitHub Release 响应失败' }
    }
  }
  const combined = `${ghRes.stdout}\n${ghRes.stderr}`
  if (/404|Not Found/i.test(combined)) {
    return { latest: null, releases: [], error: '仓库不存在或无访问权限' }
  }
  return { latest: null, releases: [], error: '无法连接 GitHub Releases API（请检查网络或代理）' }
}

async function detectSuperagentLocal() {
  const pkg = rtReadJson<any>(posix.join(BUNDLE_DIR, 'package.json'))
  const version = String(pkg?.version || '0.0.0')
  const enginesDsh = pkg?.engines?.dsh ? String(pkg.engines.dsh) : null
  const [headRes, tagRes, remoteRes, dshRes] = await Promise.all([
    rtExists(BUNDLE_DIR) ? run('git', ['-C', BUNDLE_DIR, 'rev-parse', '--short', 'HEAD'], 10_000) : null,
    rtExists(BUNDLE_DIR)
      ? run('git', ['-C', BUNDLE_DIR, 'describe', '--tags', '--exact-match'], 10_000)
      : null,
    rtExists(BUNDLE_DIR) ? run('git', ['-C', BUNDLE_DIR, 'remote', 'get-url', 'origin'], 10_000) : null,
    run(posix.join(PATHS.dsh, 'bin', 'dsh'), ['--version'], 10_000),
  ])
  const dshVersion = dshRes.ok ? (dshRes.stdout.split('\n').pop()?.trim() ?? null) : null
  return {
    version,
    enginesDsh,
    commit: headRes?.ok ? headRes.stdout.trim() : null,
    tag: tagRes?.ok ? tagRes.stdout.trim() : null,
    originRepo: remoteRes?.ok ? parseGithubRepo(remoteRes.stdout) : null,
    dshVersion,
  }
}

async function fetchRemoteBranchHead(repo: string | null, branch: string): Promise<string | null> {
  if (!repo || !rtExists(BUNDLE_DIR)) return null
  const remoteUrl = `https://github.com/${repo}.git`
  const args = ['-C', BUNDLE_DIR, 'ls-remote', '--heads', remoteUrl, `refs/heads/${branch}`]
  let res = await run('git', args, 15_000)
  if (!res.ok) res = await run('git', args, 15_000, proxyEnv())
  if (!res.ok || !res.stdout) return null
  const sha = res.stdout.trim().split(/\s+/)[0]
  return sha && /^[a-f0-9]{7,40}$/i.test(sha) ? sha.slice(0, 7) : null
}

export async function checkUpdates(fresh = false): Promise<UpdatesResponse> {
  if (!fresh && cachedResponse && Date.now() - cachedResponse.at < CACHE_TTL_MS) {
    return cachedResponse.data
  }
  const cfg = readUpdateConfig()
  const mgrPkg = readManagerPackage()
  const localSa = await detectSuperagentLocal()
  const savedState = rtReadJson<UpdateStateRecord>(UPDATE_STATE_FILE)

  const managerRepo = cfg.managerRepo ?? mgrPkg.repo ?? DEFAULT_MANAGER_REPO
  const superagentRepo = cfg.superagentRepo ?? localSa.originRepo ?? DEFAULT_SUPERAGENT_REPO
  const superagentBranch = cfg.superagentBranch ?? DEFAULT_SUPERAGENT_BRANCH

  const [mgrRelease, saRelease, remoteCommit] = await Promise.all([
    managerRepo ? fetchReleases(managerRepo) : Promise.resolve({ latest: null, releases: [], error: null }),
    superagentRepo
      ? fetchReleases(superagentRepo)
      : Promise.resolve({ latest: null, releases: [], error: null }),
    fetchRemoteBranchHead(superagentRepo, superagentBranch),
  ])

  const manager: UpdateTargetState = {
    repo: managerRepo,
    currentVersion: mgrPkg.version,
    latest: mgrRelease.latest,
    releases: mgrRelease.releases,
    hasUpdate: Boolean(mgrRelease.latest?.tag && compareSemver(mgrRelease.latest.tag, mgrPkg.version) > 0),
    error: mgrRelease.error,
  }

  const saCurrentRef = localSa.tag || localSa.version
  const hasBranchUpdate = Boolean(remoteCommit && localSa.commit && remoteCommit !== localSa.commit)
  const superagent: SuperagentUpdateState = {
    repo: superagentRepo,
    branch: superagentBranch,
    remoteCommit,
    hasBranchUpdate,
    currentVersion: localSa.version,
    currentCommit: localSa.commit,
    currentTag: localSa.tag,
    latest: saRelease.latest,
    releases: saRelease.releases,
    hasUpdate: Boolean(
      saRelease.latest?.tag &&
        saRelease.latest.tag !== localSa.tag &&
        compareSemver(saRelease.latest.tag, saCurrentRef) > 0,
    ),
    error: saRelease.error,
    dshVersion: localSa.dshVersion,
    enginesDsh: localSa.enginesDsh,
    previousCommit: savedState?.previousCommit ?? null,
    previousTag: savedState?.previousTag ?? null,
    updatedAt: savedState?.updatedAt ?? null,
  }

  const data: UpdatesResponse = {
    checkedAt: new Date().toISOString(),
    manager,
    superagent,
  }
  cachedResponse = { at: Date.now(), data }
  return data
}

async function runPnpm(args: string[], timeoutMs = 300_000, useProxy = false) {
  const nodeBin = posix.join(PATHS.node, 'bin', 'node')
  const base = posix.join(PATHS.dsh, 'lib', 'node_modules', 'pnpm', 'bin')
  const entry = rtExists(posix.join(base, 'pnpm.cjs'))
    ? posix.join(base, 'pnpm.cjs')
    : rtExists(posix.join(base, 'pnpm.mjs'))
      ? posix.join(base, 'pnpm.mjs')
      : posix.join(PATHS.dsh, 'bin', 'pnpm')
  return run(nodeBin, [entry, ...args], timeoutMs, useProxy ? proxyEnv() : {}, BUNDLE_DIR)
}

async function listRunningProfiles(): Promise<string[]> {
  try {
    const ov = await overview()
    return ov.profiles
      .filter(
        (p) => !p.orphan && p.health?.state && p.health.state !== 'stopped' && p.health.state !== 'down',
      )
      .map((p) => p.name)
  } catch {
    return []
  }
}

async function gitFetchRef(remoteUrl: string, refspec: string) {
  const args = ['-C', BUNDLE_DIR, 'fetch', '--force', remoteUrl, refspec]
  let res = await run('git', args, 60_000)
  if (!res.ok) {
    res = await run('git', args, 60_000, proxyEnv())
  }
  return res
}

export async function applySuperagentUpdate(requestedTag?: string): Promise<SuperagentApplyResult> {
  if (superagentOpInFlight) {
    throw new Error('DSH SuperAgent 插件正在执行更新或回滚，请稍候')
  }
  superagentOpInFlight = true
  try {
    return await doApplySuperagentRelease(requestedTag)
  } finally {
    superagentOpInFlight = false
  }
}

export async function applySuperagentSourceUpdate(requestedBranch?: string): Promise<SuperagentApplyResult> {
  if (superagentOpInFlight) {
    throw new Error('DSH SuperAgent 插件正在执行更新或回滚，请稍候')
  }
  superagentOpInFlight = true
  try {
    return await doApplySuperagentSource(requestedBranch)
  } finally {
    superagentOpInFlight = false
  }
}

async function applySuperagentCommit(opts: {
  targetCommit: string
  targetLabel: string
  dshVersion: string | null
}): Promise<SuperagentApplyResult> {
  const beforeFull = await run('git', ['-C', BUNDLE_DIR, 'rev-parse', 'HEAD'], 10_000)
  if (!beforeFull.ok) throw new Error(`读取当前 commit 失败：${beforeFull.stderr}`)
  const beforeCommit = beforeFull.stdout.trim()
  const beforeShort = beforeCommit.slice(0, 7)
  const beforeTagRes = await run('git', ['-C', BUNDLE_DIR, 'describe', '--tags', '--exact-match'], 10_000)
  const beforeTag = beforeTagRes.ok ? beforeTagRes.stdout.trim() : null

  const { targetCommit, targetLabel, dshVersion } = opts

  // Version wall check against engines.dsh before touching working tree.
  const pkgShow = await run('git', ['-C', BUNDLE_DIR, 'show', `${targetCommit}:package.json`], 10_000)
  if (pkgShow.ok) {
    try {
      const nextPkg = JSON.parse(pkgShow.stdout)
      const nextEngines = nextPkg?.engines?.dsh ? String(nextPkg.engines.dsh) : null
      if (!isDshCompatible(dshVersion, nextEngines)) {
        throw new Error(
          `版本墙拦截：${targetLabel} 要求 DSH CLI ${nextEngines}，当前内置版本为 ${dshVersion}。请先升级 dsh-superagent-manager。`,
        )
      }
    } catch (e: any) {
      if (String(e?.message || '').startsWith('版本墙拦截')) throw e
    }
  }

  const diffRes = await run(
    'git',
    ['-C', BUNDLE_DIR, 'diff', '--name-only', beforeCommit, targetCommit],
    10_000,
  )
  const changed = diffRes.ok ? diffRes.stdout.split('\n').filter(Boolean) : []
  const needInstall = changed.some((f) => /^(pnpm-lock\.yaml|package\.json)$/.test(f))
  const needBuild =
    !rtExists(posix.join(BUNDLE_DIR, 'lib')) ||
    changed.some((f) => /^(src\/|tsdown\.config\.ts$|package\.json$)/.test(f))
  const needRestart =
    changed.length === 0 ||
    changed.some((f) =>
      /^(src\/|prompts\/|locale\/|skills\/|cordis\.patch\.yml$|package\.json$|tsdown\.config\.ts$)/.test(f),
    )

  const checkoutRes = await run(
    'git',
    ['-C', BUNDLE_DIR, 'checkout', '-f', '-B', 'deploy', targetCommit],
    30_000,
  )
  if (!checkoutRes.ok) {
    throw new Error(`切换到 ${targetLabel} 失败：${checkoutRes.stderr}`)
  }

  const rollbackOnFail = async (reason: string): Promise<SuperagentApplyResult> => {
    await run('git', ['-C', BUNDLE_DIR, 'checkout', '-f', '-B', 'deploy', beforeCommit], 30_000)
    cachedResponse = null
    return {
      ok: false,
      from: beforeTag || beforeShort,
      to: targetLabel,
      tag: targetLabel,
      installed: false,
      built: false,
      needRestart: false,
      runningProfiles: [],
      error: `${reason}（已自动回滚到 ${beforeTag || beforeShort}）`,
    }
  }

  if (needInstall) {
    let inst = await runPnpm(['install', '--prefer-offline'], 300_000, false)
    if (!inst.ok) inst = await runPnpm(['install'], 300_000, true)
    if (!inst.ok) return rollbackOnFail(`依赖安装失败：${inst.stderr || inst.stdout}`.slice(0, 400))
  }

  if (needBuild) {
    const built = await runPnpm(['build'], 180_000, false)
    if (!built.ok) return rollbackOnFail(`构建失败：${built.stderr || built.stdout}`.slice(0, 400))
  }

  const record: UpdateStateRecord = {
    previousCommit: beforeCommit,
    previousTag: beforeTag,
    currentCommit: targetCommit,
    currentTag: targetLabel,
    updatedAt: new Date().toISOString(),
  }
  rtWriteText(UPDATE_STATE_FILE, `${JSON.stringify(record, null, 2)}\n`)
  cachedResponse = null

  const runningProfiles = needRestart ? await listRunningProfiles() : []
  return {
    ok: true,
    from: beforeTag || beforeShort,
    to: targetLabel,
    tag: targetLabel,
    installed: needInstall,
    built: needBuild,
    needRestart,
    runningProfiles,
  }
}

async function doApplySuperagentRelease(requestedTag?: string): Promise<SuperagentApplyResult> {
  if (!rtExists(BUNDLE_DIR)) {
    throw new Error(`找不到 DSH SuperAgent 插件目录：${BUNDLE_DIR}`)
  }
  const status = await checkUpdates(true)
  const targetTag = (requestedTag || status.superagent.latest?.tag || '').trim()
  if (!targetTag) throw new Error('没有可用的 GitHub Release 版本可更新')
  if (!TAG_RE.test(targetTag)) throw new Error(`非法的 Release 标签：${targetTag}`)
  const repo = status.superagent.repo
  if (!repo) throw new Error('未配置 DSH SuperAgent 插件更新源')

  const remoteUrl = `https://github.com/${repo}.git`
  const fetchRes = await gitFetchRef(remoteUrl, `refs/tags/${targetTag}:refs/tags/${targetTag}`)
  if (!fetchRes.ok) {
    throw new Error(`拉取 Release ${targetTag} 失败：${fetchRes.stderr || fetchRes.stdout}`)
  }

  const targetCommitRes = await run('git', ['-C', BUNDLE_DIR, 'rev-parse', `${targetTag}^{commit}`], 10_000)
  if (!targetCommitRes.ok) {
    throw new Error(`无法解析标签 ${targetTag}：${targetCommitRes.stderr}`)
  }
  return applySuperagentCommit({
    targetCommit: targetCommitRes.stdout.trim(),
    targetLabel: targetTag,
    dshVersion: status.superagent.dshVersion,
  })
}

async function doApplySuperagentSource(requestedBranch?: string): Promise<SuperagentApplyResult> {
  if (!rtExists(BUNDLE_DIR)) {
    throw new Error(`找不到 DSH SuperAgent 插件目录：${BUNDLE_DIR}`)
  }
  const status = await checkUpdates(true)
  const branch = (requestedBranch || status.superagent.branch || DEFAULT_SUPERAGENT_BRANCH).trim()
  if (!TAG_RE.test(branch)) throw new Error(`非法的分支名：${branch}`)
  const repo = status.superagent.repo
  if (!repo) throw new Error('未配置 DSH SuperAgent 插件更新源')

  const remoteUrl = `https://github.com/${repo}.git`
  const fetchRes = await gitFetchRef(remoteUrl, `refs/heads/${branch}`)
  if (!fetchRes.ok) {
    throw new Error(`拉取分支 ${branch} 失败：${fetchRes.stderr || fetchRes.stdout}`)
  }

  const targetCommitRes = await run('git', ['-C', BUNDLE_DIR, 'rev-parse', 'FETCH_HEAD'], 10_000)
  if (!targetCommitRes.ok) {
    throw new Error(`无法解析分支 ${branch}：${targetCommitRes.stderr}`)
  }
  const targetCommit = targetCommitRes.stdout.trim()
  return applySuperagentCommit({
    targetCommit,
    targetLabel: `${branch}@${targetCommit.slice(0, 7)}`,
    dshVersion: status.superagent.dshVersion,
  })
}

export async function rollbackSuperagent(): Promise<SuperagentApplyResult> {
  if (superagentOpInFlight) {
    throw new Error('DSH SuperAgent 插件正在执行更新或回滚，请稍候')
  }
  superagentOpInFlight = true
  try {
    return await doRollbackSuperagent()
  } finally {
    superagentOpInFlight = false
  }
}

async function doRollbackSuperagent(): Promise<SuperagentApplyResult> {
  const record = rtReadJson<UpdateStateRecord>(UPDATE_STATE_FILE)
  if (!record?.previousCommit) {
    throw new Error('没有可回滚的上一版本记录')
  }
  const beforeRes = await run('git', ['-C', BUNDLE_DIR, 'rev-parse', 'HEAD'], 10_000)
  const currentCommit = beforeRes.ok ? beforeRes.stdout.trim() : ''
  const targetCommit = record.previousCommit

  const diffRes = currentCommit
    ? await run('git', ['-C', BUNDLE_DIR, 'diff', '--name-only', currentCommit, targetCommit], 10_000)
    : { ok: false, stdout: '' }
  const changed = diffRes.ok ? diffRes.stdout.split('\n').filter(Boolean) : ['package.json', 'src/']
  const needInstall = changed.some((f) => /^(pnpm-lock\.yaml|package\.json)$/.test(f))
  const needBuild = changed.some((f) => /^(src\/|tsdown\.config\.ts$|package\.json$)/.test(f))

  const checkoutRes = await run(
    'git',
    ['-C', BUNDLE_DIR, 'checkout', '-f', '-B', 'deploy', targetCommit],
    30_000,
  )
  if (!checkoutRes.ok) throw new Error(`回滚切换失败：${checkoutRes.stderr}`)

  if (needInstall) {
    let inst = await runPnpm(['install', '--prefer-offline'], 300_000, false)
    if (!inst.ok) inst = await runPnpm(['install'], 300_000, true)
    if (!inst.ok) throw new Error(`回滚依赖安装失败：${inst.stderr || inst.stdout}`.slice(0, 400))
  }
  if (needBuild) {
    const built = await runPnpm(['build'], 180_000, false)
    if (!built.ok) throw new Error(`回滚构建失败：${built.stderr || built.stdout}`.slice(0, 400))
  }

  const nextRecord: UpdateStateRecord = {
    previousCommit: currentCommit || null,
    previousTag: record.currentTag,
    currentCommit: targetCommit,
    currentTag: record.previousTag,
    updatedAt: new Date().toISOString(),
  }
  rtWriteText(UPDATE_STATE_FILE, `${JSON.stringify(nextRecord, null, 2)}\n`)
  cachedResponse = null

  const runningProfiles = await listRunningProfiles()
  return {
    ok: true,
    from: record.currentTag || currentCommit.slice(0, 7),
    to: record.previousTag || targetCommit.slice(0, 7),
    tag: record.previousTag || targetCommit.slice(0, 7),
    installed: needInstall,
    built: needBuild,
    needRestart: true,
    runningProfiles,
  }
}
