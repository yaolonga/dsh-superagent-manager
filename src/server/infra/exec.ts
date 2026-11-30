import { execFile, execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { layout, resolveRoot } from './config.js'

export const RUNTIME = process.env.DSH_SA_BASE || resolveRoot()
export const PATHS = layout(RUNTIME)
export const DSH_HOME = PATHS.dshHome
export const PROFILES = join(DSH_HOME, 'profiles')
export const PROJECTS = PATHS.projects
export const LOGS = join(PATHS.root, 'bundles', 'dsh-superagent', '.artifacts')
export const MODELS = PATHS.modelsFile
export const PORT = Number(process.env.PORT || 3090)
export const TOKEN = process.env.PM_TOKEN || randomBytes(18).toString('base64url')

export const CHILD_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  DSH_HOME,
  PATH: `${PATHS.bin}:${join(PATHS.node, 'bin')}:${join(PATHS.dsh, 'bin')}:/usr/local/bin:/usr/bin:/bin`,
}

export interface RunResult {
  ok: boolean
  code: number | string
  stdout: string
  stderr: string
}

export function isWsl(): boolean {
  if (process.platform !== 'linux') return false
  try {
    return /microsoft/i.test(readFileSync('/proc/version', 'utf8'))
  } catch {
    return false
  }
}

export function run(
  cmd: string,
  args: string[],
  timeout = 180_000,
  extraEnv: NodeJS.ProcessEnv = {},
  cwd?: string,
  maxBuffer = 4 * 1024 * 1024,
): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { cwd, env: { ...CHILD_ENV, ...extraEnv }, timeout, maxBuffer },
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
}

export function runWithInput(
  cmd: string,
  args: string[],
  input: string,
  timeout = 60_000,
  extraEnv: NodeJS.ProcessEnv = {},
): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = execFile(
      cmd,
      args,
      { env: { ...CHILD_ENV, ...extraEnv }, timeout, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          code: error?.code ?? 0,
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || '').trim(),
        })
      },
    )
    child.stdin?.end(input)
  })
}

export function runStreaming(
  command: string,
  args: string[],
  timeoutMs: number,
  extraEnv: NodeJS.ProcessEnv,
  onChunk?: (text: string) => void,
): Promise<RunResult> {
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
    child.stdout.on('data', (chunk) => {
      const text = chunk.toString()
      stdout += text
      onChunk?.(text)
    })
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

/** Detects WSL host gateway proxy (only applies inside WSL). */
export function gatewayProxy(): string | undefined {
  if (!isWsl()) return undefined
  try {
    const route = execFileSync('ip', ['route'], { encoding: 'utf8' })
    const gw = /default via (\d+\.\d+\.\d+\.\d+)/.exec(route)?.[1]
    return gw ? `http://${gw}:7897` : undefined
  } catch {
    return undefined
  }
}

/** Proxy env for outbound GitHub calls inside WSL. */
export function proxyEnv(): NodeJS.ProcessEnv {
  if (process.env.HTTPS_PROXY || process.env.https_proxy) return {}
  const proxy = gatewayProxy()
  if (!proxy) return {}
  return { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy, NO_PROXY: '127.0.0.1,localhost' }
}

/** Listening TCP ports (Linux `ss` with macOS `lsof` fallback). */
export async function listeningPorts(env: NodeJS.ProcessEnv = CHILD_ENV): Promise<Set<number>> {
  const ss = await run('ss', ['-ltn'], 10_000, env)
  if (ss.ok) {
    return new Set([...ss.stdout.matchAll(/:(\d{2,5})\s/g)].map((m) => Number(m[1])))
  }
  const lsof = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN'], 10_000, env)
  return new Set([...lsof.stdout.matchAll(/:(\d{2,5})\s+\(LISTEN\)/g)].map((m) => Number(m[1])))
}

export function isPortListening(port: number): boolean {
  try {
    const output = execFileSync('ss', ['-ltn'], { encoding: 'utf8' })
    return new RegExp(`:${port}\\b`).test(output)
  } catch {
    try {
      const output = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' })
      return output.includes('LISTEN')
    } catch {
      return false
    }
  }
}

export function existsAny(...paths: string[]): boolean {
  return paths.some((p) => existsSync(p))
}
