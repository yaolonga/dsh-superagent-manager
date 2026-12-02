/**
 * Cross-platform RuntimeAdapter:
 *   - On Linux / macOS: executes commands and accesses files natively.
 *   - On Windows: runs the HTTP server & React UI natively on the Windows host,
 *     bridging DSH runtime commands via `wsl.exe` (argument array, never shell-interpolated)
 *     and small config file I/O via `\\wsl.localhost\<distro>\...`. Heavy directory ops
 *     (rm/mv/cp) execute inside WSL natively so they stay fast and avoid 9P overhead.
 */
import { type ChildProcess, execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  type Dirent,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname } from 'node:path'

export interface WslDetection {
  available: boolean
  distro: string | null
  distros: string[]
  user: string | null
  home: string
}

function detectWsl(): WslDetection {
  const preferred = process.env.DSH_SAM_WSL_DISTRO?.trim() || ''
  const preferredUser = process.env.DSH_SAM_WSL_USER?.trim() || ''
  const winUser = (process.env.USERNAME ?? 'user').toLowerCase()
  const listed = spawnSync('wsl.exe', ['-l', '-q'], { encoding: 'buffer', timeout: 10_000 })
  if (listed.status !== 0) {
    return { available: false, distro: null, distros: [], user: null, home: `/home/${winUser}` }
  }
  const distros = listed.stdout
    .toString('utf16le')
    .replace(/\0/g, '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!distros.length) {
    return { available: false, distro: null, distros: [], user: null, home: `/home/${winUser}` }
  }
  const distro = (preferred && distros.includes(preferred) ? preferred : distros[0]) ?? distros[0]

  // Auto-detect the target Linux user: explicit env > user owning .dsh-superagent-manager > matching winUser > default WSL user.
  let user: string | null = preferredUser || null
  let home = `/home/${winUser}`
  if (!user) {
    const uncHomeRoot = `\\\\wsl.localhost\\${distro}\\home`
    try {
      const homeUsers = readdirSync(uncHomeRoot, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
      const owner =
        homeUsers.find(
          (u) =>
            existsSync(`${uncHomeRoot}\\${u}\\.dsh-superagent-manager`) ||
            existsSync(`${uncHomeRoot}\\${u}\\.dsh-super-agent-manager`),
        ) ?? homeUsers.find((u) => u.toLowerCase() === winUser)
      if (owner) {
        user = owner
        home = `/home/${owner}`
      }
    } catch {
      /* fall through to sh $HOME probe */
    }
  }
  if (!user) {
    const homeRes = spawnSync('wsl.exe', ['-d', distro, '--', 'sh', '-c', 'printf %s "$HOME"'], {
      encoding: 'utf8',
      timeout: 10_000,
    })
    if (homeRes.status === 0 && homeRes.stdout.trim().startsWith('/')) {
      home = homeRes.stdout.trim()
    }
  } else {
    home = user === 'root' ? '/root' : `/home/${user}`
  }
  return { available: true, distro, distros, user, home }
}

export const IS_WIN_HOST = process.platform === 'win32'
export const WSL_INFO: WslDetection = IS_WIN_HOST
  ? detectWsl()
  : { available: false, distro: null, distros: [], user: null, home: homedir() }

export const RUNTIME_HOME: string = IS_WIN_HOST ? WSL_INFO.home : homedir()

export function isRunningInWslLinux(): boolean {
  if (process.platform !== 'linux') return false
  try {
    return /microsoft/i.test(readFileSync('/proc/version', 'utf8'))
  } catch {
    return false
  }
}

/** True when DSH runs inside WSL (either Windows host bridging to WSL, or running directly inside WSL). */
export const USES_WSL = IS_WIN_HOST || isRunningInWslLinux()

/** Converts a POSIX runtime path (e.g. `/home/yaolong/...`) to a host-accessible fs path. */
export function toHostPath(runtimePath: string): string {
  if (!IS_WIN_HOST) return runtimePath
  if (!WSL_INFO.distro) return runtimePath
  if (/^[A-Za-z]:\\|^\\\\/.test(runtimePath)) return runtimePath
  const normalized = runtimePath.startsWith('/') ? runtimePath : `/${runtimePath}`
  return `\\\\wsl.localhost\\${WSL_INFO.distro}${normalized.replace(/\//g, '\\')}`
}

/** Safe filesystem helpers that transparently map POSIX runtime paths on Windows. */
export const rtExists = (p: string): boolean => {
  if (IS_WIN_HOST && !WSL_INFO.available) return false
  const host = toHostPath(p)
  try {
    if (existsSync(host)) return true
    if (IS_WIN_HOST) {
      // On Windows, Node's existsSync/lstatSync returns false/EISDIR for Linux symlinks
      // exposed over \\wsl.localhost\... (9P reparse points). Fall back to parent readdir.
      const parent = dirname(host)
      const name = basename(host)
      if (parent && parent !== host && name && existsSync(parent)) {
        return readdirSync(parent).includes(name)
      }
    }
    return false
  } catch {
    return false
  }
}

export const rtReadText = (p: string): string => readFileSync(toHostPath(p), 'utf8')
export const rtReadBuffer = (p: string): Buffer => readFileSync(toHostPath(p))

export function rtReadJson<T = any>(p: string): T | undefined {
  try {
    return JSON.parse(rtReadText(p)) as T
  } catch {
    return undefined
  }
}

export function rtMkdir(p: string): void {
  mkdirSync(toHostPath(p), { recursive: true })
}

export function rtWriteText(p: string, content: string, mode?: number): void {
  const host = toHostPath(p)
  mkdirSync(dirname(host), { recursive: true })
  writeFileSync(host, content, !IS_WIN_HOST && mode ? { mode } : undefined)
  if (IS_WIN_HOST && mode === 0o600 && WSL_INFO.available && WSL_INFO.distro) {
    const userArgs = WSL_INFO.user ? ['-u', WSL_INFO.user] : []
    spawnSync('wsl.exe', ['-d', WSL_INFO.distro, ...userArgs, '--', 'chmod', '600', p], {
      stdio: 'ignore',
      timeout: 5000,
    })
  }
}

export function rtWriteBuffer(p: string, data: Buffer, mode?: number): void {
  const host = toHostPath(p)
  mkdirSync(dirname(host), { recursive: true })
  writeFileSync(host, data, !IS_WIN_HOST && mode ? { mode } : undefined)
  if (IS_WIN_HOST && mode === 0o600 && WSL_INFO.available && WSL_INFO.distro) {
    const userArgs = WSL_INFO.user ? ['-u', WSL_INFO.user] : []
    spawnSync('wsl.exe', ['-d', WSL_INFO.distro, ...userArgs, '--', 'chmod', '600', p], {
      stdio: 'ignore',
      timeout: 5000,
    })
  }
}

export function rtListDir(p: string): Dirent[] {
  if (IS_WIN_HOST && !WSL_INFO.available) return []
  try {
    return readdirSync(toHostPath(p), { withFileTypes: true })
  } catch {
    return []
  }
}

export const rtStat = (p: string) => statSync(toHostPath(p))

export function rtRemoveFileSync(p: string): void {
  try {
    rmSync(toHostPath(p), { force: true })
  } catch {
    /* ignore */
  }
}

/** Async recursive remove: runs `rm -rf` inside WSL on Windows to avoid slow 9P tree walks. */
export async function rtRemoveTree(p: string): Promise<void> {
  if (IS_WIN_HOST) {
    if (!WSL_INFO.available || !WSL_INFO.distro) return
    await rtExec('rm', ['-rf', '--', p], { timeout: 120_000 })
    return
  }
  await rm(p, { recursive: true, force: true })
}

/* ---------- process execution inside the runtime ---------- */

export interface RtExecResult {
  ok: boolean
  code: number | string
  stdout: string
  stderr: string
}

export interface RtExecOptions {
  env?: Record<string, string | undefined>
  cwd?: string
  timeout?: number
  maxBuffer?: number
}

function buildWslCommand(cmd: string, args: string[], opts: RtExecOptions): { bin: string; argv: string[] } {
  if (!IS_WIN_HOST) return { bin: cmd, argv: args }
  const distro = WSL_INFO.distro ?? ''
  const argv: string[] = []
  if (distro) argv.push('-d', distro)
  if (WSL_INFO.user) argv.push('-u', WSL_INFO.user)
  if (opts.cwd) argv.push('--cd', opts.cwd)
  argv.push('--')
  const envEntries = Object.entries(opts.env ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[0] !== 'ComSpec',
  )
  if (envEntries.length) {
    argv.push('env', ...envEntries.map(([k, v]) => `${k}=${v}`), cmd, ...args)
  } else {
    argv.push(cmd, ...args)
  }
  return { bin: 'wsl.exe', argv }
}

function sanitizeWslText(raw: string): string {
  if (!IS_WIN_HOST) return raw
  // wsl.exe emits its NAT localhost proxy notice in UTF-16LE on stderr; strip those NUL-interleaved lines.
  return raw
    .split(/\r?\n/)
    .filter(line => !/^(?:w\0s\0l\0:|wsl:)/.test(line))
    .join('\n')
    .trim()
}

export function rtExec(cmd: string, args: string[], opts: RtExecOptions = {}): Promise<RtExecResult> {
  if (IS_WIN_HOST && !WSL_INFO.available) {
    return Promise.resolve({ ok: false, code: -1, stdout: '', stderr: 'WSL 未安装或不可用' })
  }
  const { bin, argv } = buildWslCommand(cmd, args, opts)
  return new Promise((resolve) => {
    execFile(
      bin,
      argv,
      {
        cwd: IS_WIN_HOST ? undefined : opts.cwd,
        env: IS_WIN_HOST ? process.env : { ...process.env, ...opts.env },
        timeout: opts.timeout ?? 180_000,
        maxBuffer: opts.maxBuffer ?? 4 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          code: error?.code ?? 0,
          stdout: sanitizeWslText(String(stdout || '')),
          stderr: sanitizeWslText(String(stderr || '')),
        })
      },
    )
  })
}

export function rtExecSync(cmd: string, args: string[], opts: RtExecOptions = {}): string {
  if (IS_WIN_HOST && !WSL_INFO.available) throw new Error('WSL 未安装或不可用')
  const { bin, argv } = buildWslCommand(cmd, args, opts)
  return execFileSync(bin, argv, {
    cwd: IS_WIN_HOST ? undefined : opts.cwd,
    env: IS_WIN_HOST ? process.env : { ...process.env, ...opts.env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: opts.timeout ?? 15_000,
    maxBuffer: opts.maxBuffer ?? 4 * 1024 * 1024,
  })
}

export function rtExecWithInput(
  cmd: string,
  args: string[],
  input: string,
  opts: RtExecOptions = {},
): Promise<RtExecResult> {
  if (IS_WIN_HOST && !WSL_INFO.available) {
    return Promise.resolve({ ok: false, code: -1, stdout: '', stderr: 'WSL 未安装或不可用' })
  }
  const { bin, argv } = buildWslCommand(cmd, args, opts)
  return new Promise((resolve) => {
    const child = execFile(
      bin,
      argv,
      {
        cwd: IS_WIN_HOST ? undefined : opts.cwd,
        env: IS_WIN_HOST ? process.env : { ...process.env, ...opts.env },
        timeout: opts.timeout ?? 60_000,
        maxBuffer: opts.maxBuffer ?? 1024 * 1024,
      },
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

export function rtSpawn(cmd: string, args: string[], opts: RtExecOptions = {}): ChildProcess {
  const { bin, argv } = buildWslCommand(cmd, args, opts)
  return spawn(bin, argv, {
    cwd: IS_WIN_HOST ? undefined : opts.cwd,
    env: IS_WIN_HOST ? process.env : { ...process.env, ...opts.env },
  })
}
