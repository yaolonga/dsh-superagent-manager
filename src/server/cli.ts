#!/usr/bin/env node
/**
 * Cross-platform host entry for DSH SuperAgent Manager:
 *   - Linux / macOS: runs the control plane directly on the host.
 *   - Windows: detects WSL2 and launches the Linux runtime inside WSL, opening the
 *     browser on the Windows host. If WSL2 or the runtime root is not yet installed,
 *     serves a lightweight onboarding page on the Windows host so users never hit a
 *     dead terminal.
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { layout, resolveRoot } from './infra/config.js'

const HELP = `dsh-profile-manager — 管理 DeepSeek Harness profile 的本地 Web 应用

用法:
  dsh-profile-manager [选项]

选项:
  -p, --port <n>       监听端口（默认 3090，也可用 PORT）
  -r, --root <dir>     管理器根目录（默认 $DSH_SAM_ROOT 或 ~/.dsh-super-agent-manager）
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

function serveWindowsGuide(portNum: number, wslReady: boolean, distros: string[], root: string) {
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>DSH SuperAgent Manager · Windows 环境引导</title>
<style>
body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f7f8fa;color:#111;display:grid;place-items:center;min-height:100vh;padding:24px}
.card{max-width:640px;width:100%;background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:26px 28px;box-shadow:0 4px 20px rgba(0,0,0,.05)}
h1{margin:0 0 8px;font-size:18px}p{color:#555;font-size:13.5px;line-height:1.6}
pre{background:#111827;color:#f3f4f6;padding:12px 14px;border-radius:8px;overflow:auto;font-size:12.5px}
.tag{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;margin-right:6px}
.ok{background:#dcfce7;color:#166534}.warn{background:#fef3c7;color:#92400e}
</style></head><body><div class="card">
<h1>DSH SuperAgent Manager（Windows 宿主机引导）</h1>
<p>DeepSeek Harness 的 SuperAgent 插件依赖 Linux 环境，因此在 Windows 上通过 <b>WSL2</b> 作为底层运行环境，本界面则直接在 Windows 浏览器中打开。</p>
<p><span class="tag ${wslReady ? 'ok' : 'warn'}">WSL2：${wslReady ? `已检测到 (${distros.join(', ')})` : '未安装'}</span>
<span class="tag warn">运行根：${root} 未初始化</span></p>
${!wslReady ? '<h3>第 1 步：安装 WSL2（管理员 PowerShell）</h3><pre>wsl --install -d Ubuntu-22.04</pre><p>安装完成后重启电脑并创建 Linux 用户名。</p>' : ''}
<h3>${wslReady ? '第 1 步' : '第 2 步'}：在 WSL 中初始化运行环境</h3>
<pre>bash bin/init\nbash run.sh</pre>
<p>完成后重新启动本程序，会自动进入完整管理台。</p>
</div></body></html>`
  const srv = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(html)
  })
  srv.listen(portNum, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${portNum}/`
    process.stdout.write(`Windows 环境引导页已启动：${url}\n`)
    openBrowser(url)
  })
}

/* ---------- Windows host: forward runtime into WSL ---------- */
if (process.platform === 'win32') {
  const distro = flag('--wsl-distro') ?? process.env.DSH_SAM_WSL_DISTRO ?? ''
  const root =
    flag('--root|-r') ??
    process.env.DSH_SAM_ROOT ??
    `/home/${(process.env.USERNAME ?? 'user').toLowerCase()}/.dsh-super-agent-manager`

  const listed = spawnSync('wsl.exe', ['-l', '-q'], { encoding: 'buffer' })
  if (listed.status !== 0) {
    process.stderr.write('未检测到 WSL2，正在启动浏览器引导页…\n')
    serveWindowsGuide(port, false, [], root)
  } else {
    const distros = listed.stdout
      .toString('utf16le')
      .replace(/\0/g, '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    process.stdout.write(`检测到 WSL 发行版：${distros.join(', ') || '(无)'}\n`)
    const entryCheck = `cd ${JSON.stringify(root)} 2>/dev/null && test -x ./toolchain/node/bin/node && (test -f ./web/server/cli.mjs || test -f ./web/cli.mjs)`
    const checkArgs = distro
      ? ['-d', distro, '-e', 'bash', '-lc', entryCheck]
      : ['-e', 'bash', '-lc', entryCheck]
    if (spawnSync('wsl.exe', checkArgs).status !== 0) {
      process.stderr.write(`WSL 内尚未初始化：${root}，正在启动浏览器引导页…\n`)
      serveWindowsGuide(port, true, distros, root)
    } else {
      const inner =
        `cd ${JSON.stringify(root)} && ` +
        `if [ -f ./web/server/cli.mjs ]; then ./toolchain/node/bin/node ./web/server/cli.mjs --port ${port}; ` +
        `else ./toolchain/node/bin/node ./web/cli.mjs --port ${port}; fi`
      const wslArgs = distro ? ['-d', distro, '-e', 'bash', '-lc', inner] : ['-e', 'bash', '-lc', inner]
      const child = spawn('wsl.exe', wslArgs, { stdio: ['inherit', 'pipe', 'inherit'] })
      let opened = false
      child.stdout?.on('data', (chunk) => {
        const text = chunk.toString()
        process.stdout.write(text)
        const hit = /(http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+)/.exec(text)
        if (hit && !opened) {
          opened = true
          openBrowser(hit[1])
        }
      })
      child.on('exit', (code) => process.exit(code ?? 0))
    }
  }
} else {
  /* ---------- Linux / macOS host: run directly ---------- */
  const runtime = resolveRoot(flag('--root|-r') ?? process.env.DSH_SA_BASE)
  const paths = layout(runtime)

  if (!existsSync(runtime)) {
    process.stderr.write(`根目录不存在：${runtime}\n`)
    process.stderr.write(
      `先初始化：bash ${join(dirname(fileURLToPath(import.meta.url)), '../../bin/init')}\n`,
    )
    process.exit(2)
  }

  mkdirSync(paths.state, { recursive: true })
  let token = process.env.PM_TOKEN
  if (!token) {
    try {
      token = readFileSync(paths.tokenFile, 'utf8').trim()
    } catch {
      token = ''
    }
    if (!token) {
      token = randomBytes(18).toString('base64url')
      writeFileSync(paths.tokenFile, `${token}\n`, { mode: 0o600 })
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

  await import('./index.js')
  if (args.includes('--open')) openBrowser(url)
}
