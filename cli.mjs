#!/usr/bin/env node
/**
 * CLI entry: `npx dsh-profile-manager [--port 3090] [--runtime <dir>]`.
 *
 * The runtime directory is the deployment this app manages (the one holding
 * `dsh-home/`, `projects/`, `models.patch.yml`, `bin/`). It can also come from
 * DSH_SA_BASE. The token is persisted so the URL stays stable across restarts.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { layout, resolveRoot } from './config.mjs'

const HELP = `dsh-profile-manager — 管理 DeepSeek Harness profile 的本地 Web 应用

用法:
  dsh-profile-manager [选项]

选项:
  -p, --port <n>       监听端口（默认 3090，也可用 PORT）
  -r, --root <dir>     管理器根目录（默认 $DSH_SAM_ROOT 或 ~/.dsh-super-agent-manager）
      --print-token    只打印当前 token 和 URL，不启动
  -h, --help           显示这份帮助

根目录结构:
  <root>/config/  dsh-home/  data/  toolchain/  web/  state/  logs/  bin/

首次使用:
  Windows 需要 WSL2：管理员 PowerShell 执行 wsl --install -d Ubuntu-22.04
  然后在 WSL 里运行 bash bin/init 安装运行时，再启动本应用。
`

const args = process.argv.slice(2)
const flag = name => {
  const names = name.split('|')
  const index = args.findIndex(arg => names.includes(arg))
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

// Windows: Node runs on the host, the real runtime lives inside WSL.
if (process.platform === 'win32') {
  const { spawnSync } = await import('node:child_process')
  const distro = flag('--wsl-distro') ?? process.env.DSH_SAM_WSL_DISTRO ?? ''
  const root = flag('--root|-r') ?? process.env.DSH_SAM_ROOT ?? '/home/' + (process.env.USERNAME ?? 'user').toLowerCase() + '/.dsh-super-agent-manager'
  const inner = `cd ${JSON.stringify(root)} 2>/dev/null || exit 9; ` +
    `./toolchain/node/bin/node ./web/cli.mjs --port ${port}`
  const wslArgs = ['-e', 'bash', '-lc', inner]
  if (distro) wslArgs.unshift('-d', distro)
  // -l lists distributions as UTF-16 with NUL bytes; strip them before parsing.
  const listed = spawnSync('wsl.exe', ['-l', '-q'], { encoding: 'buffer' })
  if (listed.status !== 0) {
    process.stderr.write('未检测到 WSL。请先在管理员 PowerShell 执行：\n  wsl --install -d Ubuntu-22.04\n')
    process.exit(2)
  }
  const distros = listed.stdout.toString('utf16le').replace(/\0/g, '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  process.stdout.write(`检测到 WSL 发行版：${distros.join(', ') || '(无)'}\n`)
  process.stdout.write(`在 WSL 内启动：${root}\n`)
  const child = spawnSync('wsl.exe', wslArgs, { stdio: 'inherit' })
  if (child.status === 9) {
    process.stderr.write(`WSL 内还没有初始化：${root}\n请在 WSL 里执行 bash bin/init\n`)
  }
  process.exit(child.status ?? 1)
}

const runtime = resolveRoot(flag('--root|-r') ?? process.env.DSH_SA_BASE)
const paths = layout(runtime)

if (!existsSync(runtime)) {
  process.stderr.write(`根目录不存在：${runtime}\n`)
  process.stderr.write(`先初始化：bash ${join(dirname(fileURLToPath(import.meta.url)), 'bin', 'init')}\n`)
  process.exit(2)
}
if (!existsSync(paths.configFile)) {
  process.stderr.write(`提示：${paths.configFile} 不存在，将使用默认配置。\n`)
}

// Persist the token so a restarting app keeps the same URL.
mkdirSync(paths.state, { recursive: true })
let token = process.env.PM_TOKEN
if (!token) {
  try { token = readFileSync(paths.tokenFile, 'utf8').trim() } catch { token = '' }
  if (!token) {
    token = randomBytes(18).toString('base64url')
    writeFileSync(paths.tokenFile, token + '\n', { mode: 0o600 })
  }
}

const url = `http://127.0.0.1:${port}/?token=${token}`
if (args.includes('--print-token')) {
  process.stdout.write(`${url}\n`)
  process.exit(0)
}

process.env.PORT = String(port)
process.env.PM_TOKEN = token
process.env.DSH_SA_BASE = runtime

await import('./server.mjs')
