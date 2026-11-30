import { randomBytes } from 'node:crypto'
import { posix } from 'node:path'
import { layout, resolveRuntimeRoot } from './config.js'
import {
  IS_WIN_HOST,
  RUNTIME_HOME,
  rtExec,
  rtExecSync,
  rtExecWithInput,
  rtSpawn,
  type RtExecResult,
  USES_WSL,
} from './runtime.js'

export const RUNTIME = process.env.DSH_SA_BASE || resolveRuntimeRoot(RUNTIME_HOME)
export const PATHS = layout(RUNTIME)
export const DSH_HOME = PATHS.dshHome
export const PROFILES = posix.join(DSH_HOME, 'profiles')
export const PROJECTS = PATHS.projects
export const LOGS = posix.join(PATHS.root, 'bundles', 'dsh-superagent', '.artifacts')
export const MODELS = PATHS.modelsFile
export const HOST = process.env.HOST || '127.0.0.1'
export const PORT = Number(process.env.PORT || 3090)
export const TOKEN = process.env.PM_TOKEN || randomBytes(18).toString('base64url')

export const RUNTIME_BASE_ENV: Record<string, string> = {
  DSH_HOME,
  PATH: `${PATHS.bin}:${posix.join(PATHS.node, 'bin')}:${posix.join(PATHS.dsh, 'bin')}:/usr/local/bin:/usr/bin:/bin`,
}

export type RunResult = RtExecResult

export function run(
  cmd: string,
  args: string[],
  timeout = 180_000,
  extraEnv: Record<string, string | undefined> = {},
  cwd?: string,
  maxBuffer = 4 * 1024 * 1024,
): Promise<RunResult> {
  return rtExec(cmd, args, {
    env: { ...RUNTIME_BASE_ENV, ...extraEnv },
    cwd,
    timeout,
    maxBuffer,
  })
}

export function runWithInput(
  cmd: string,
  args: string[],
  input: string,
  timeout = 60_000,
  extraEnv: Record<string, string | undefined> = {},
): Promise<RunResult> {
  return rtExecWithInput(cmd, args, input, {
    env: { ...RUNTIME_BASE_ENV, ...extraEnv },
    timeout,
  })
}

export function runStreaming(
  command: string,
  args: string[],
  timeoutMs: number,
  extraEnv: Record<string, string | undefined>,
  onChunk?: (text: string) => void,
): Promise<RunResult> {
  return new Promise(resolve => {
    const child = rtSpawn(command, args, { env: { ...RUNTIME_BASE_ENV, ...extraEnv } })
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
    child.stdout?.on('data', chunk => {
      const text = chunk.toString()
      stdout += text
      onChunk?.(text)
    })
    child.stderr?.on('data', chunk => {
      const text = chunk.toString()
      stderr += text
      onChunk?.(text)
    })
    child.on('error', error => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ ok: false, code: -1, stdout, stderr: String(error?.message ?? error) })
    })
    child.on('exit', code => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ ok: code === 0, code: code ?? -1, stdout, stderr })
    })
  })
}

let cachedGatewayProxy: string | null | undefined

/** Detects WSL host gateway proxy (cached so we don't spawn `ip route` repeatedly). */
export function gatewayProxy(): string | undefined {
  if (!USES_WSL) return undefined
  if (cachedGatewayProxy !== undefined) return cachedGatewayProxy ?? undefined
  try {
    const route = rtExecSync('ip', ['route'], { timeout: 5000 })
    const gw = /default via (\d+\.\d+\.\d+\.\d+)/.exec(route)?.[1]
    cachedGatewayProxy = gw ? `http://${gw}:7897` : null
    return cachedGatewayProxy ?? undefined
  } catch {
    cachedGatewayProxy = null
    return undefined
  }
}

export function proxyEnv(): Record<string, string> {
  if (!IS_WIN_HOST && (process.env.HTTPS_PROXY || process.env.https_proxy)) return {}
  const proxy = gatewayProxy()
  if (!proxy) return {}
  return { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy, NO_PROXY: '127.0.0.1,localhost' }
}

/** Listening TCP ports inside the runtime (Linux `ss` with macOS `lsof` fallback). */
export async function listeningPorts(env: Record<string, string | undefined> = RUNTIME_BASE_ENV): Promise<Set<number>> {
  const ss = await run('ss', ['-ltn'], 10_000, env)
  if (ss.ok) {
    return new Set([...ss.stdout.matchAll(/:(\d{2,5})\s/g)].map(m => Number(m[1])))
  }
  const lsof = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN'], 10_000, env)
  return new Set([...lsof.stdout.matchAll(/:(\d{2,5})\s+\(LISTEN\)/g)].map(m => Number(m[1])))
}

export function isPortListening(port: number): boolean {
  try {
    const output = rtExecSync('ss', ['-ltn'], { timeout: 5000 })
    return new RegExp(`:${port}\\b`).test(output)
  } catch {
    try {
      const output = rtExecSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { timeout: 5000 })
      return output.includes('LISTEN')
    } catch {
      return false
    }
  }
}
