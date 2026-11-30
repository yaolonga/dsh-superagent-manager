#!/usr/bin/env node
/**
 * Unified host entry (Option B):
 *   The HTTP control-plane server and React web UI ALWAYS run directly on the host
 *   machine (Windows, macOS, or Linux). On Windows, DSH runtime commands and files
 *   are transparently bridged to WSL via `RuntimeAdapter`. Even if WSL is not yet
 *   installed, the full React UI boots on the Windows host so users can follow the
 *   guided setup directly in their browser.
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { layout, resolveRuntimeRoot } from './infra/config.js'
import { IS_WIN_HOST, RUNTIME_HOME, WSL_INFO, rtExists, rtReadText, rtWriteText } from './infra/runtime.js'

const HELP = `dsh-superagent-manager — 管理 DeepSeek Harness profile 的本地 Web 应用

用法:
  dsh-superagent-manager [选项]

选项:
  -p, --port <n>       监听端口（默认 3090，也可用 PORT）
      --host <addr>    监听地址（默认 127.0.0.1，也可用 HOST；局域网访问可设 0.0.0.0）
  -r, --root <dir>     管理器根目录（默认 $DSH_SAM_ROOT 或 ~/.dsh-superagent-manager）
      --wsl-distro <d> Windows 下指定 WSL 发行版（默认自动检测）
      --open           启动后自动打开系统浏览器
      --print-token    只打印当前 token 和 URL，不启动
  -h, --help           显示这份帮助
`

const args = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const names = name.split('|')
  const index = args.findIndex((arg) => names.includes(arg))
  return index === -1 ? undefined : args[index + 1]
}
if (args.includes('-h') || args.includes('--help')) {
  process.stdout.write(HELP)
  process.exit(0)
}

const rawPort = flag('--port|-p') ?? process.env.PORT ?? '3090'
const port = Number(rawPort)
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  process.stderr.write(`端口不合法：${rawPort}\n`)
  process.exit(2)
}

const host = (flag('--host') ?? process.env.HOST ?? '127.0.0.1').trim() || '127.0.0.1'

const wslDistroArg = flag('--wsl-distro')
if (wslDistroArg) process.env.DSH_SAM_WSL_DISTRO = wslDistroArg

function openBrowser(url: string) {
  try {
    if (process.platform === 'win32')
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
    else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
  } catch {
    /* ignore */
  }
}

const runtime = resolveRuntimeRoot(RUNTIME_HOME, flag('--root|-r') ?? process.env.DSH_SA_BASE)
const paths = layout(runtime)

if (IS_WIN_HOST) {
  if (WSL_INFO.available) {
    process.stdout.write(`Windows 宿主机模式：已桥接 WSL（${WSL_INFO.distro}），运行根 ${runtime}\n`)
  } else {
    process.stdout.write('Windows 宿主机模式：尚未检测到 WSL2，管理台将以引导模式启动\n')
  }
}

// Resolve or persist the auth token (in runtime root if available, otherwise host fallback).
let token = process.env.PM_TOKEN || ''
if (!token) {
  if (!IS_WIN_HOST || WSL_INFO.available) {
    try {
      if (rtExists(paths.tokenFile)) token = rtReadText(paths.tokenFile).trim()
    } catch {
      token = ''
    }
    if (!token) {
      token = randomBytes(18).toString('base64url')
      try {
        rtWriteText(paths.tokenFile, `${token}\n`, 0o600)
      } catch {
        /* runtime root not initialised yet; keep ephemeral token */
      }
    }
  } else {
    const hostFallbackDir = join(homedir(), '.dsh-superagent-manager')
    const hostTokenFile = join(hostFallbackDir, 'token')
    try {
      if (existsSync(hostTokenFile)) token = readFileSync(hostTokenFile, 'utf8').trim()
    } catch {
      token = ''
    }
    if (!token) {
      token = randomBytes(18).toString('base64url')
      try {
        mkdirSync(hostFallbackDir, { recursive: true })
        writeFileSync(hostTokenFile, `${token}\n`)
      } catch {
        /* ignore */
      }
    }
  }
}

const displayHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host
const url = `http://${displayHost}:${port}/?token=${token}`
if (args.includes('--print-token')) {
  process.stdout.write(`${url}\n`)
  process.exit(0)
}

process.env.HOST = host
process.env.PORT = String(port)
process.env.PM_TOKEN = token
process.env.DSH_SA_BASE = runtime

await import('./index.js')
if (args.includes('--open')) openBrowser(url)
