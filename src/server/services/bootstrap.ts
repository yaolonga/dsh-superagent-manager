import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BootstrapJobState } from '../../shared/types.js'
import { PATHS, proxyEnv, runStreaming } from '../infra/exec.js'
import { IS_WIN_HOST, WSL_INFO } from '../infra/runtime.js'

const MAX_LOG_CHARS = 120_000
const MAX_JOBS = 10
const jobs = new Map<string, BootstrapJobState>()
let latestJobId: string | null = null

function locatePackageRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [resolve(here, '../..'), resolve(here, '../../..')]
  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'scripts', 'init.sh'))) return dir
  }
  return process.cwd()
}

function toRuntimeScriptPath(hostPath: string): string {
  if (!IS_WIN_HOST) return hostPath
  const winDrive = /^([A-Za-z]):[\\/](.*)$/.exec(hostPath)
  if (winDrive) {
    return `/mnt/${winDrive[1].toLowerCase()}/${winDrive[2].replace(/\\/g, '/')}`
  }
  return hostPath.replace(/\\/g, '/')
}

export function readBootstrapJob(id: string): BootstrapJobState | null {
  return jobs.get(id) ?? null
}

export function latestBootstrapJob(): BootstrapJobState | null {
  return latestJobId ? (jobs.get(latestJobId) ?? null) : null
}

export function startBootstrapJob(opts: { withLark?: boolean } = {}): BootstrapJobState {
  if (IS_WIN_HOST && !WSL_INFO.available) {
    throw new Error('尚未检测到 WSL2，请先在 Windows 管理员 PowerShell 中运行：wsl --install -d Ubuntu-22.04')
  }
  const existing = latestBootstrapJob()
  if (existing && existing.status === 'running') {
    return existing
  }

  const pkgRoot = locatePackageRoot()
  const hostScript = resolve(pkgRoot, 'scripts', 'init.sh')
  if (!existsSync(hostScript)) {
    throw new Error(`找不到初始化脚本：${hostScript}`)
  }

  const id = randomBytes(6).toString('hex')
  const withLark = Boolean(opts.withLark)
  const job: BootstrapJobState = {
    id,
    status: 'running',
    withLark,
    startedAt: new Date().toISOString(),
    endedAt: null,
    exitCode: null,
    log: '',
  }
  jobs.set(id, job)
  latestJobId = id
  while (jobs.size > MAX_JOBS) {
    const oldest = jobs.keys().next().value
    if (!oldest || oldest === id) break
    jobs.delete(oldest)
  }

  const runtimeScript = toRuntimeScriptPath(hostScript)
  const args = [runtimeScript, '--root', PATHS.root]
  if (withLark) args.push('--with-lark')

  const pEnv = proxyEnv()
  const runEnv: Record<string, string> = Object.keys(pEnv).length
    ? pEnv
    : { HTTPS_PROXY: '', HTTP_PROXY: '', https_proxy: '', http_proxy: '', ALL_PROXY: '', all_proxy: '' }

  void runStreaming('bash', args, 15 * 60 * 1000, runEnv, (chunk) => {
    // Strip UTF-16LE / NUL noise and WSL NAT proxy warning lines.
    const clean = chunk
      .replace(/\0/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/^wsl:[^\n]*\n?/gim, '')
    job.log = (job.log + clean).slice(-MAX_LOG_CHARS)
  }).then((res) => {
    job.status = res.ok ? 'done' : 'failed'
    job.exitCode = res.code
    job.endedAt = new Date().toISOString()
    if (!res.ok && res.stderr && !job.log.includes(res.stderr.trim())) {
      job.log = `${job.log}\n${res.stderr}`.slice(-MAX_LOG_CHARS)
    }
  })

  return job
}
