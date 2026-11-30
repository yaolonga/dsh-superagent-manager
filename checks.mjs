/**
 * Environment checks for a superagent deployment.
 *
 * Each check answers "is this piece healthy right now" by looking at the real
 * files, processes and APIs — not by assuming. Status meanings:
 *   ok   — verified working
 *   warn — usable but degraded, or worth a look
 *   fail — this piece is broken and something will not work
 */
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { layout } from './config.mjs'
import { zstdDecompressSync } from 'node:zlib'

const exec = (cmd, args, env, timeout = 30_000) => new Promise(resolve => {
  execFile(cmd, args, { env, timeout, maxBuffer: 2 * 1024 * 1024 }, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() })
  })
})

const readJson = path => {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return undefined }
}
const list = dir => {
  try { return readdirSync(dir, { withFileTypes: true }) } catch { return [] }
}
const du = async (path, env) => {
  const result = await exec('du', ['-sh', path], env)
  return result.ok ? result.stdout.split('\t')[0] : '?'
}

/** Newest startup log that carries a panel token for this port. */
function panelToken(logs, port) {
  const files = list(logs)
    .filter(entry => entry.isFile() && entry.name.endsWith('.log'))
    .map(entry => ({ name: entry.name, at: statSync(join(logs, entry.name)).mtimeMs }))
    .sort((a, b) => b.at - a.at)
  for (const file of files) {
    const text = readFileSync(join(logs, file.name), 'utf8')
    const hit = new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=([A-Za-z0-9_-]+)`).exec(text)
    if (hit) return hit[1]
  }
  return undefined
}

async function management(logs, port, path) {
  const token = panelToken(logs, port)
  if (!token) return undefined
  const base = `http://127.0.0.1:${port}`
  const login = await fetch(`${base}/?token=${token}`, { redirect: 'manual' })
  const cookie = (login.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).join('; ')
  const response = await fetch(`${base}/orchestrator/api/${path}`, {
    headers: { 'x-orchestrator-request': '1', origin: base, cookie },
  })
  if (!response.ok) return undefined
  return response.json()
}

/** Reads the cwd recorded in a Session log header (first zstd frame is the header line). */
function sessionCwd(file) {
  try {
    const raw = readFileSync(file)
    let end = raw.length
    for (let i = 4; i + 3 < raw.length; i++) {
      if (raw[i] === 0x28 && raw[i + 1] === 0xb5 && raw[i + 2] === 0x2f && raw[i + 3] === 0xfd) { end = i; break }
    }
    const first = zstdDecompressSync(raw.subarray(0, end)).toString('utf8')
    const line = first.split('\n').find(Boolean)
    return JSON.parse(line).cwd
  } catch {
    return undefined
  }
}

/** Sessions whose recorded cwd no longer exists — the usual symptom after moving a state directory. */
function danglingSessionCwds(sessionsRoot) {
  const dangling = []
  for (const project of list(sessionsRoot)) {
    if (!project.isDirectory()) continue
    for (const session of list(join(sessionsRoot, project.name))) {
      if (!session.isDirectory()) continue
      const dir = join(sessionsRoot, project.name, session.name)
      const marker = list(dir).find(entry => entry.name.startsWith('session.v4.jsonl'))
      if (!marker) continue
      const cwd = sessionCwd(join(dir, marker.name))
      if (!cwd) continue
      if (!existsSync(cwd)) dangling.push({ session: session.name, cwd })
    }
  }
  return dangling
}

/** General environment checks: the runtime a profile needs, with no per-profile entries. */
export async function runChecks(runtime) {
  return collect(runtime, { perProfile: false })
}

/** Checks for one profile only (its sources, state, service, permissions). */
export async function runProfileChecks(runtime, profile) {
  return collect(runtime, { perProfile: true, only: profile })
}

/** Ports something is listening on, from `ss -ltn`. */
async function listeningPorts(env) {
  const result = await exec('ss', ['-ltn'], env)
  return new Set([...(result.stdout || '').matchAll(/:(\d{2,5})\s/g)].map(match => Number(match[1])))
}

async function collect(runtime, options = { perProfile: false }) {
  const paths = layout(runtime)
  const env = {
    ...process.env,
    DSH_HOME: paths.dshHome,
    PATH: `${paths.bin}:${join(paths.node, 'bin')}:${join(paths.dsh, 'bin')}:/usr/local/bin:/usr/bin:/bin`,
  }
  const logs = join(paths.root, 'bundles', 'dsh-superagent', '.artifacts')
  const profilesDir = join(paths.dshHome, 'profiles')
  const projectsDir = paths.projects
  const checks = []
  const add = (id, title, status, detail, hint) => checks.push({ id, title, status, detail, hint })

  /* ---------- runtime ---------- */
  add('runtime-root', '运行根目录', existsSync(runtime) ? 'ok' : 'fail', runtime)
  const pythonVersion = (await exec('python3', ['--version'], env)).stdout
  add('runtime-python', 'python3（profile 服务脚本依赖）', pythonVersion ? 'ok' : 'fail',
    pythonVersion || '缺少 python3：启动/停止 profile 会失败', 'sudo apt-get install -y python3')
  const nodeVersion = (await exec(join(paths.node, 'bin', 'node'), ['--version'], env)).stdout
  add('runtime-node', 'Node 运行时', nodeVersion ? 'ok' : 'fail', nodeVersion || 'runtime/node/bin/node 不可用')

  const dshVersion = (await exec(join(paths.dsh, 'bin', 'dsh'), ['--version'], env)).stdout.split('\n').pop()
  const engines = readJson(join(paths.root, 'bundles', 'dsh-superagent', 'package.json'))?.engines?.dsh
  let dshStatus = dshVersion ? 'ok' : 'fail'
  let dshDetail = `DSH ${dshVersion || '?'}`
  if (dshVersion && engines) {
    // Prototype pins ^0.2.1-alpha.2: the same 0.2.x line works, 0.2.2+ breaks it.
    const installed = dshVersion.replace(/^v/, '')
    const compatible = installed.startsWith('0.2.1')
    dshStatus = compatible ? 'ok' : 'fail'
    dshDetail += ` · 原型要求 engines.dsh ${engines}`
    if (!compatible) dshDetail += '（版本墙：原型钉 0.2.1 线，升级会让它坏掉）'
  }
  add('runtime-dsh', 'DSH CLI', dshStatus, dshDetail)

  const gitVersion = (await exec('git', ['--version'], env)).stdout
  add('runtime-git', 'git', gitVersion ? 'ok' : 'fail', gitVersion || 'git 不可用', '需要 ≥ 2.32 才能读取 DSH 写的凭据配置')

  const ghVersion = (await exec(join(paths.gh, 'bin', 'gh'), ['--version'], env)).stdout.split('\n')[0]
  add('runtime-gh', 'GitHub CLI', ghVersion ? 'ok' : 'fail', ghVersion || 'gh 不可用')

  const larkPath = join(paths.lark, 'bin', 'lark-cli')
  const larkVersion = existsSync(larkPath)
    ? (await exec(larkPath, ['--version'], env)).stdout.split('\n').pop()
    : ''
  add('runtime-lark', '飞书 CLI', larkVersion ? 'ok' : 'warn',
    larkVersion || '未安装（只在启用飞书来源时需要）', '缺省可用 npm --global --prefix <运行根>/lark 安装 @larksuite/cli')

  /* ---------- github identity ---------- */
  const auth = await exec(join(paths.bin, 'gh-agent'), ['auth', 'status'], env)
  const loggedIn = /Logged in to \S+ account (\S+)/.exec(auth.stdout + auth.stderr)
  add('gh-agent', '机器人 GitHub 身份', loggedIn ? 'ok' : 'fail',
    loggedIn ? `已登录：${loggedIn[1]}` : '未登录',
    '登录：bin/gh-agent auth login --hostname github.com --git-protocol https --web')

  /* ---------- shared model layer ---------- */
  const modelsPath = paths.modelsFile
  if (existsSync(modelsPath)) {
    const text = readFileSync(modelsPath, 'utf8')
    const provider = /agent-default-model[\s\S]*?provider:\s*(\S+)/.exec(text)?.[1]
    const model = /agent-default-model[\s\S]*?model:\s*(\S+)/.exec(text)?.[1]
    const providers = [...new Set([...text.matchAll(/^ {6}([a-z0-9-]+):$/gm)].map(m => m[1]))]
    add('models-default', '共享默认模型', provider && model ? 'ok' : 'fail',
      provider && model ? `${provider} / ${model}` : 'models.patch.yml 里找不到默认模型')
    add('models-providers', 'provider 定义', providers.length ? 'ok' : 'warn', `${providers.length} 个：${providers.join(', ')}`)
    // Only the default provider's key decides whether Evals can run; the others are alternates.
    const envFile = paths.envFile
    const envKeys = existsSync(envFile)
      ? [...readFileSync(envFile, 'utf8').matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/gm)].map(m => m[1])
      : []
    const defaultProviderBlock = provider
      ? new RegExp(`\\n {6}${provider}:[\\s\\S]*?(?=\\n {6}[a-z0-9-]+:|\\n[^ ]|$)`).exec(text)?.[0] ?? ''
      : ''
    const defaultKey = /apiKeyEnv:\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(defaultProviderBlock)?.[1]
    if (!defaultKey) {
      add('models-keys', '默认 provider 密钥', 'ok', `${provider} 走账号授权，不需要环境变量`)
    } else if (envKeys.includes(defaultKey)) {
      add('models-keys', '默认 provider 密钥', 'ok', `${provider} 需要 ${defaultKey}，env.local 已提供`)
    } else {
      add('models-keys', '默认 provider 密钥', 'fail',
        `${provider} 需要 ${defaultKey}，但 env.local 里没有——评估与执行都会失败`,
        `在 ${envFile} 里补上 ${defaultKey}=…`)
    }
    const allKeys = [...new Set([...text.matchAll(/apiKeyEnv:\s*([A-Za-z_][A-Za-z0-9_]*)/g)].map(m => m[1]))]
    const missing = allKeys.filter(key => !envKeys.includes(key) && key !== defaultKey)
    if (missing.length) {
      add('models-alternates', '备用 provider 密钥', 'warn',
        `${missing.length} 个备用 provider 缺密钥：${missing.join(', ')}（不影响默认模型）`)
    }
  } else {
    add('models-default', '共享默认模型', 'fail', 'models.patch.yml 不存在')
  }

  /* ---------- disk ---------- */
  {
    const archive = join(paths.root, '_archive')
    if (existsSync(archive)) {
      const size = await exec('du', ['-sb', archive], env)
      const mb = Math.round(Number((size.stdout || '').split(/\s+/)[0] || 0) / 1048576)
      add('disk-archive', '归档体积', mb > 2048 ? 'warn' : 'ok', `${mb} MB`,
        mb > 2048 ? '归档超过 2GB，可在 _archive/removed-profiles 里手动清理' : undefined)
    }
    const disk = await exec('df', ['-Pk', paths.root], env)
    const columns = (disk.stdout || '').split('\n')[1]?.split(/\s+/) ?? []
    const availGb = Number(columns[3] || 0) / 1048576
    add('disk-free', '可用磁盘', availGb < 2 ? 'fail' : availGb < 10 ? 'warn' : 'ok',
      `${availGb.toFixed(1)} GB 可用`, availGb < 2 ? '磁盘空间不足，profile 可能写不进去' : undefined)
  }

  /* ---------- per profile ---------- */
  const profiles = list(profilesDir).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
  const listening = await listeningPorts(env)

  /* ---------- half-deleted profiles ---------- */
  {
    const orphans = profiles.filter(name => !existsSync(join(projectsDir, name, 'project.json')))
    add('orphan-profiles', '半删除的 profile', orphans.length ? 'fail' : 'ok',
      orphans.length ? `${orphans.join('、')}：有 profile 目录但缺 project.json，删除后重建即可` : '没有残留的 profile 目录')
  }

  /* ---------- source scope conflicts ---------- */  {
    const repos = new Map()
    const chats = new Map()
    const clones = new Map()
    const portOwners = new Map()
    const push = (map, value, name) => {
      if (!value) return
      if (!map.has(value)) map.set(value, [])
      map.get(value).push(name)
    }
    for (const name of profiles) {
      const project = readJson(join(projectsDir, name, 'project.json')) ?? {}
      push(repos, project.repo, name)
      push(clones, project.clone, name)
      push(chats, project.feishu?.chatId, name)
      // The port is part of a profile's scope as well.
      const overlay = join(projectsDir, name, 'machine.patch.yml')
      if (existsSync(overlay)) {
        const port = /port:\s*(\d+)/.exec(readFileSync(overlay, 'utf8'))?.[1]
        push(portOwners, port, name)
      }
    }
    const dupes = []
    for (const [value, owners] of repos) if (owners.length > 1) dupes.push(`仓库 ${value}：${owners.join('、')}`)
    for (const [value, owners] of chats) if (owners.length > 1) dupes.push(`飞书群 ${value}：${owners.join('、')}`)
    for (const [value, owners] of clones) if (owners.length > 1) dupes.push(`clone ${value}：${owners.join('、')}`)
    for (const [value, owners] of portOwners) if (owners.length > 1) dupes.push(`端口 ${value}：${owners.join('、')}`)
    const broad = profiles.filter(name => (readJson(join(projectsDir, name, 'project.json')) ?? {}).feishu?.otherChats === 'mentions')
    if (broad.length > 1) dupes.push(`「所有群 @」被多个 profile 同时开启：${broad.join('、')}`)
    add('scope-conflicts', '来源作用域冲突', dupes.length ? 'fail' : 'ok',
      dupes.length ? `多个 profile 抢同一资源：${dupes.join('；')}` : '每个 profile 独占仓库 / 群 / clone 目录')
  }
  if (!options.perProfile) {
    add('profiles', 'profile 数量', profiles.length ? 'ok' : 'warn', profiles.join(', ') || '还没有 profile')
  }

  for (const name of profiles) {
    if (options.perProfile && options.only && name !== options.only) continue
    if (!options.perProfile) break
    const projectDir = join(projectsDir, name)
    const overlayPath = join(projectDir, 'machine.patch.yml')
    if (!existsSync(overlayPath)) {
      add(`p:${name}:overlay`, `${name} · 机器覆盖层`, 'fail', `${overlayPath} 不存在`)
      continue
    }
    const overlay = readFileSync(overlayPath, 'utf8')
    const port = Number(/^\s*port:\s*(\d+)/m.exec(overlay)?.[1])
    const stateDir = /^\s*stateDir:\s*(.+)$/m.exec(overlay)?.[1]?.trim()
    const sessionsDir = /session-persistence-jsonl[\s\S]*?root:\s*(.+)$/m.exec(overlay)?.[1]?.trim()
    const storagesDir = /storage-json[\s\S]*?root:\s*(.+)$/m.exec(overlay)?.[1]?.trim()
    const feishuOn = /- id:\s*dsh-superagent-feishu\s*\n\s*disabled:\s*false/.test(overlay)

    add(`p:${name}:port`, `${name} · 端口`, port ? 'ok' : 'fail', port ? String(port) : '覆盖层里没有端口')
    add(`p:${name}:statedir`, `${name} · 状态目录`, stateDir && existsSync(stateDir) ? 'ok' : 'fail',
      stateDir ? `${stateDir}${existsSync(stateDir) ? '' : ' （不存在）'}` : '未配置')
    for (const [label, dir] of [['会话目录', sessionsDir], ['工作区登记目录', storagesDir]]) {
      if (!dir) continue
      add(`p:${name}:${label}`, `${name} · ${label}`, existsSync(dir) ? 'ok' : 'fail',
        `${dir}${existsSync(dir) ? '' : ' （不存在）'}`)
    }

    const workerBin = stateDir ? join(stateDir, 'worker-bin') : undefined
    const shims = workerBin ? list(workerBin).filter(entry => entry.isFile()).map(entry => entry.name) : []
    add(`p:${name}:shims`, `${name} · 命令垫片`, shims.includes('gh') ? 'ok' : 'warn',
      shims.length ? shims.join(', ') : '没有 worker-bin（首次启动后生成）')

    const disk = stateDir ? await du(stateDir, env) : '?'
    add(`p:${name}:disk`, `${name} · 状态库体积`, 'ok', disk)

    const health = port ? await management(logs, port, 'state') : undefined
    if (!health) {
      // A dead management API can also mean "port taken by a leftover process".
      const busy = port && listening.has(port)
      add(`p:${name}:service`, `${name} · 服务`, 'fail',
        `端口 ${port ?? '?'} 的管理 API 没有响应${busy ? '（端口仍被监听：可能有残留进程）' : ''}`,
        busy ? `ss -ltnp | grep :${port}` : undefined)
    } else {
      const runtimeState = health.health?.runtime?.state
      add(`p:${name}:service`, `${name} · 服务`, runtimeState === 'ready' ? 'ok' : 'warn',
        `runtime=${runtimeState} · setup=${health.setup?.problem?.code ?? 'ok'}`
        + ` · github=${health.health?.github?.state ?? '—'}`
        + (feishuOn ? ` · feishu=${health.health?.feishu?.state ?? '—'}` : ''))
      const errors = Object.entries(health.errors ?? {})
      if (errors.length) add(`p:${name}:errors`, `${name} · 组件错误`, 'fail', errors.map(([k, v]) => `${k}: ${v}`).join('; '))
      if (!health.masterId) add(`p:${name}:master`, `${name} · 主会话`, 'warn', '没有 masterId')
    }

    const project = readJson(join(projectDir, 'project.json'))
    if (project?.repo) {
      if (loggedIn) {
        const access = await exec(join(paths.bin, 'gh-agent'),
          ['api', `repos/${project.repo}`, '--jq', '.permissions.push'], env)
        add(`p:${name}:repo`, `${name} · 仓库写权限`, access.stdout === 'true' ? 'ok' : 'fail',
          `${project.repo} → push=${access.stdout || '?'}`,
          '把机器人账号邀请为协作者并接受邀请')
      }
      const clone = project.clone
      if (clone) {
        add(`p:${name}:clone`, `${name} · 基线 clone`, existsSync(join(clone, '.git')) ? 'ok' : 'fail',
          `${clone}${existsSync(join(clone, '.git')) ? '' : ' （不存在）'}`)
      }
    }

    if (feishuOn) {
      const botConfig = join(homedir(), '.lark-cli-dsh-superagent', 'config.json')
      add(`p:${name}:feishu-bot`, `${name} · 飞书 bot 配置`, existsSync(botConfig) ? 'ok' : 'fail',
        existsSync(botConfig) ? botConfig : '还没有 robot-only 配置',
        'printf %s "$SECRET" | lark-cli config init --app-id cli_xxx --app-secret-stdin')
    }

    if (sessionsDir && existsSync(sessionsDir)) {
      const dangling = danglingSessionCwds(sessionsDir)
      add(`p:${name}:sessions`, `${name} · 会话目录一致性`, dangling.length ? 'warn' : 'ok',
        dangling.length ? `${dangling.length} 个会话的 cwd 目录已不存在（搬过目录？）` : '全部可解析')
    }

    if (storagesDir) {
      const registry = readJson(join(storagesDir, 'workspace.json'))
      const paths = Object.values(registry?.tables?.workspaces ?? {}).map(ws => ws.path)
      const missing = paths.filter(path => !existsSync(path))
      if (paths.length) {
        add(`p:${name}:workspaces`, `${name} · 工作区登记`, missing.length ? 'warn' : 'ok',
          missing.length ? `指向已删目录：${missing.map(p => p.replace(runtime, '~')).join(', ')}` : `${paths.length} 个工作区可解析`)
      }
    }
  }

  const summary = { ok: checks.filter(c => c.status === 'ok').length, warn: checks.filter(c => c.status === 'warn').length, fail: checks.filter(c => c.status === 'fail').length }
  return { checkedAt: new Date().toISOString(), summary, checks }
}
