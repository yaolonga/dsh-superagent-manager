import { posix } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import type { CheckItem, DoctorResponse } from '../../shared/types.js'
import { layout } from '../infra/config.js'
import { listDir, management, readJson } from '../infra/dsh-client.js'
import { listeningPorts, proxyEnv, run } from '../infra/exec.js'
import { RUNTIME_HOME, rtExists, rtReadBuffer, rtReadText } from '../infra/runtime.js'

const du = async (path: string, env: Record<string, string | undefined>): Promise<string> => {
  const result = await run('du', ['-sh', path], 30_000, env)
  return result.ok ? result.stdout.split('\t')[0] : '?'
}

function sessionCwd(file: string): string | undefined {
  try {
    const raw = rtReadBuffer(file)
    let end = raw.length
    for (let i = 4; i + 3 < raw.length; i++) {
      if (raw[i] === 0x28 && raw[i + 1] === 0xb5 && raw[i + 2] === 0x2f && raw[i + 3] === 0xfd) {
        end = i
        break
      }
    }
    const first = zstdDecompressSync(raw.subarray(0, end)).toString('utf8')
    const line = first.split('\n').find(Boolean)
    return line ? JSON.parse(line).cwd : undefined
  } catch {
    return undefined
  }
}

function danglingSessionCwds(sessionsRoot: string) {
  const dangling: { session: string; cwd: string }[] = []
  for (const project of listDir(sessionsRoot)) {
    if (!project.isDirectory()) continue
    for (const session of listDir(posix.join(sessionsRoot, project.name))) {
      if (!session.isDirectory()) continue
      const dir = posix.join(sessionsRoot, project.name, session.name)
      const marker = listDir(dir).find(entry => entry.name.startsWith('session.v4.jsonl'))
      if (!marker) continue
      const cwd = sessionCwd(posix.join(dir, marker.name))
      if (!cwd) continue
      if (!rtExists(cwd)) dangling.push({ session: session.name, cwd })
    }
  }
  return dangling
}

export async function runChecks(runtime: string): Promise<DoctorResponse> {
  return collect(runtime, { perProfile: false })
}

export async function runProfileChecks(runtime: string, profile: string): Promise<DoctorResponse> {
  return collect(runtime, { perProfile: true, only: profile })
}

async function collect(runtime: string, options: { perProfile: boolean; only?: string }): Promise<DoctorResponse> {
  const paths = layout(runtime)
  const env: Record<string, string | undefined> = {
    ...proxyEnv(),
    DSH_HOME: paths.dshHome,
    PATH: `${paths.bin}:${posix.join(paths.node, 'bin')}:${posix.join(paths.dsh, 'bin')}:/usr/local/bin:/usr/bin:/bin`,
  }
  const logs = posix.join(paths.root, 'bundles', 'dsh-superagent', '.artifacts')
  const profilesDir = posix.join(paths.dshHome, 'profiles')
  const projectsDir = paths.projects
  const checks: CheckItem[] = []
  const add = (id: string, title: string, status: 'ok' | 'warn' | 'fail', detail: string, hint?: string) =>
    checks.push({ id, title, status, detail, hint })

  /* ---------- parallel runtime & disk & identity probes ---------- */
  const larkPath = posix.join(paths.lark, 'bin', 'lark-cli')
  const pnpmCjs = posix.join(paths.dsh, 'lib', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
  const pnpmMjs = posix.join(paths.dsh, 'lib', 'node_modules', 'pnpm', 'bin', 'pnpm.mjs')
  const pnpmBin = posix.join(paths.dsh, 'bin', 'pnpm')
  const pnpmProbe = rtExists(pnpmCjs)
    ? run(posix.join(paths.node, 'bin', 'node'), [pnpmCjs, '--version'], 15_000, env)
    : rtExists(pnpmMjs)
      ? run(posix.join(paths.node, 'bin', 'node'), [pnpmMjs, '--version'], 15_000, env)
      : rtExists(pnpmBin)
        ? run(pnpmBin, ['--version'], 15_000, env)
        : Promise.resolve({ ok: false, code: 1, stdout: '', stderr: '' })
  const archiveDir = posix.join(paths.root, '_archive')
  const [pyRes, tmuxRes, nodeRes, dshRes, pnpmRes, gitRes, ghRes, larkRes, authRes, archiveSizeRes, diskRes, listening] =
    await Promise.all([
      run('python3', ['--version'], 15_000, env),
      run('tmux', ['-V'], 15_000, env),
      run(posix.join(paths.node, 'bin', 'node'), ['--version'], 15_000, env),
      run(posix.join(paths.dsh, 'bin', 'dsh'), ['--version'], 15_000, env),
      pnpmProbe,
      run('git', ['--version'], 15_000, env),
      run(posix.join(paths.gh, 'bin', 'gh'), ['--version'], 15_000, env),
      rtExists(larkPath)
        ? run(larkPath, ['--version'], 15_000, env)
        : Promise.resolve({ ok: false, code: 1, stdout: '', stderr: '' }),
      run(posix.join(paths.bin, 'gh-agent'), ['auth', 'status'], 20_000, env),
      rtExists(archiveDir)
        ? run('du', ['-sk', archiveDir], 15_000, env)
        : Promise.resolve({ ok: false, code: 1, stdout: '', stderr: '' }),
      run('df', ['-Pk', paths.root], 15_000, env),
      listeningPorts(env),
    ])

  add('runtime-root', '运行根目录', rtExists(runtime) ? 'ok' : 'fail', runtime)
  add(
    'runtime-python',
    'python3（profile 服务脚本依赖）',
    pyRes.stdout ? 'ok' : 'fail',
    pyRes.stdout || '缺少 python3：启动/停止 profile 会失败',
    'sudo apt-get install -y python3',
  )
  add(
    'runtime-tmux',
    'tmux（profile 后台会话托管）',
    tmuxRes.stdout ? 'ok' : 'fail',
    tmuxRes.stdout || '缺少 tmux：启动 profile 后台服务会失败',
    'Ubuntu/Debian: sudo apt-get install -y tmux；麒麟/RHEL: yum install -y tmux',
  )
  add('runtime-node', 'Node 运行时', nodeRes.stdout ? 'ok' : 'fail', nodeRes.stdout || 'runtime/node/bin/node 不可用')

  const dshVersion = dshRes.stdout.split('\n').pop()
  const engines = readJson<any>(posix.join(paths.root, 'bundles', 'dsh-superagent', 'package.json'))?.engines?.dsh
  let dshStatus: 'ok' | 'fail' = dshVersion ? 'ok' : 'fail'
  let dshDetail = `DSH ${dshVersion || '?'}`
  if (dshVersion && engines) {
    const installed = dshVersion.replace(/^v/, '')
    const compatible = installed.startsWith('0.2.1')
    dshStatus = compatible ? 'ok' : 'fail'
    dshDetail += ` · 原型要求 engines.dsh ${engines}`
    if (!compatible) dshDetail += '（版本墙：原型钉 0.2.1 线，升级会让它坏掉）'
  }
  add('runtime-dsh', 'DSH CLI', dshStatus, dshDetail)
  const pnpmVersion = pnpmRes.stdout.split('\n').pop()?.trim() ?? ''
  add(
    'runtime-pnpm',
    '内置 pnpm（插件安装与构建依赖）',
    pnpmVersion ? 'ok' : 'fail',
    pnpmVersion ? `v${pnpmVersion.replace(/^v/, '')}` : '缺少内置 pnpm，请运行「一键初始化运行环境」',
  )
  const bundleLib = posix.join(paths.root, 'bundles', 'dsh-superagent', 'lib', 'index.js')
  add(
    'runtime-superagent-bundle',
    'DSH SuperAgent 插件产物',
    rtExists(bundleLib) ? 'ok' : 'fail',
    rtExists(bundleLib) ? '已拉取并构建（lib/index.js 就绪）' : '尚未拉取或构建，创建 profile 会失败',
    rtExists(bundleLib) ? undefined : '在「安装引导」页点击「一键初始化运行环境」自动构建',
  )
  add(
    'runtime-git',
    'git',
    gitRes.stdout ? 'ok' : 'fail',
    gitRes.stdout || 'git 不可用',
    '需要 ≥ 2.32 才能读取 DSH 写的凭据配置',
  )
  const ghVersion = ghRes.stdout.split('\n')[0]
  add('runtime-gh', 'GitHub CLI', ghVersion ? 'ok' : 'fail', ghVersion || 'gh 不可用')
  const larkVersion = larkRes.stdout.split('\n').pop() ?? ''
  add(
    'runtime-lark',
    '飞书 CLI',
    larkVersion ? 'ok' : 'warn',
    larkVersion || '未安装（只在启用飞书来源时需要）',
    '缺省可用 npm --global --prefix <运行根>/toolchain/lark 安装 @larksuite/cli',
  )

  const loggedIn = /Logged in to \S+ account (\S+)/.exec(authRes.stdout + authRes.stderr)
  add(
    'gh-agent',
    '机器人 GitHub 身份',
    loggedIn ? 'ok' : 'fail',
    loggedIn ? `已登录：${loggedIn[1]}` : '未登录',
    '登录：bin/gh-agent auth login --hostname github.com --git-protocol https --web',
  )

  /* ---------- shared model layer ---------- */
  const modelsPath = paths.modelsFile
  if (rtExists(modelsPath)) {
    const text = rtReadText(modelsPath)
    const provider = /agent-default-model[\s\S]*?provider:\s*(\S+)/.exec(text)?.[1]
    const model = /agent-default-model[\s\S]*?model:\s*(\S+)/.exec(text)?.[1]
    const providers = [...new Set([...text.matchAll(/^ {6}([a-z0-9-]+):$/gm)].map(m => m[1]))]
    add(
      'models-default',
      '共享默认模型',
      provider && model ? 'ok' : 'fail',
      provider && model ? `${provider} / ${model}` : 'models.patch.yml 里找不到默认模型',
    )
    add(
      'models-providers',
      'provider 定义',
      providers.length ? 'ok' : 'warn',
      `${providers.length} 个：${providers.join(', ')}`,
    )
    const envFile = paths.envFile
    const envKeys = rtExists(envFile)
      ? [...rtReadText(envFile).matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/gm)].map(m => m[1])
      : []
    const defaultProviderBlock = provider
      ? (new RegExp(`\\n {6}${provider}:[\\s\\S]*?(?=\\n {6}[a-z0-9-]+:|\\n[^ ]|$)`).exec(text)?.[0] ?? '')
      : ''
    const defaultKey = /apiKeyEnv:\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(defaultProviderBlock)?.[1]
    if (!defaultKey) {
      add('models-keys', '默认 provider 密钥', 'ok', `${provider} 走账号授权，不需要环境变量`)
    } else if (envKeys.includes(defaultKey)) {
      add('models-keys', '默认 provider 密钥', 'ok', `${provider} 需要 ${defaultKey}，env.local 已提供`)
    } else {
      add(
        'models-keys',
        '默认 provider 密钥',
        'fail',
        `${provider} 需要 ${defaultKey}，但 env.local 里没有——评估与执行都会失败`,
        `在 ${envFile} 里补上 ${defaultKey}=…`,
      )
    }
    const allKeys = [...new Set([...text.matchAll(/apiKeyEnv:\s*([A-Za-z_][A-Za-z0-9_]*)/g)].map(m => m[1]))]
    const missing = allKeys.filter(key => !envKeys.includes(key) && key !== defaultKey)
    if (missing.length) {
      add(
        'models-alternates',
        '备用 provider 密钥',
        'warn',
        `${missing.length} 个备用 provider 缺密钥：${missing.join(', ')}（不影响默认模型）`,
      )
    }
  } else {
    add('models-default', '共享默认模型', 'fail', 'models.patch.yml 不存在')
  }

  /* ---------- disk ---------- */
  if (rtExists(archiveDir)) {
    const mb = Math.round(Number((archiveSizeRes.stdout || '').split(/\s+/)[0] || 0) / 1024)
    add(
      'disk-archive',
      '归档体积',
      mb > 2048 ? 'warn' : 'ok',
      `${mb} MB`,
      mb > 2048 ? '归档超过 2GB，可在 _archive/removed-profiles 里清理' : undefined,
    )
  }
  const columns = (diskRes.stdout || '').split('\n')[1]?.split(/\s+/) ?? []
  const availGb = Number(columns[3] || 0) / 1048576
  add(
    'disk-free',
    '可用磁盘',
    availGb < 2 ? 'fail' : availGb < 10 ? 'warn' : 'ok',
    `${availGb.toFixed(1)} GB 可用`,
    availGb < 2 ? '磁盘空间不足，profile 可能写不进去' : undefined,
  )

  /* ---------- per profile ---------- */
  const profiles = listDir(profilesDir)
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()

  const orphans = profiles.filter(name => !rtExists(posix.join(projectsDir, name, 'project.json')))
  add(
    'orphan-profiles',
    '半删除的 profile',
    orphans.length ? 'fail' : 'ok',
    orphans.length ? `${orphans.join('、')}：有 profile 目录但缺 project.json，删除后重建即可` : '没有残留的 profile 目录',
  )

  {
    const repos = new Map<string, string[]>()
    const chats = new Map<string, string[]>()
    const dingtalkChats = new Map<string, string[]>()
    const clones = new Map<string, string[]>()
    const portOwners = new Map<string, string[]>()
    const push = (map: Map<string, string[]>, value: string | undefined | null, name: string) => {
      if (!value) return
      const arr = map.get(value) ?? []
      arr.push(name)
      map.set(value, arr)
    }
    for (const name of profiles) {
      const project = readJson<any>(posix.join(projectsDir, name, 'project.json')) ?? {}
      push(repos, project.repo, name)
      push(clones, project.clone, name)
      push(chats, project.feishu?.chatId, name)
      push(dingtalkChats, project.dingtalk?.chatId, name)
      const overlay = posix.join(projectsDir, name, 'machine.patch.yml')
      if (rtExists(overlay)) {
        const port = /port:\s*(\d+)/.exec(rtReadText(overlay))?.[1]
        push(portOwners, port, name)
      }
    }
    const dupes: string[] = []
    for (const [value, owners] of repos) if (owners.length > 1) dupes.push(`仓库 ${value}：${owners.join('、')}`)
    for (const [value, owners] of chats) if (owners.length > 1) dupes.push(`飞书群 ${value}：${owners.join('、')}`)
    for (const [value, owners] of dingtalkChats) if (owners.length > 1) dupes.push(`钉钉群 ${value}：${owners.join('、')}`)
    for (const [value, owners] of clones) if (owners.length > 1) dupes.push(`clone ${value}：${owners.join('、')}`)
    for (const [value, owners] of portOwners) if (owners.length > 1) dupes.push(`端口 ${value}：${owners.join('、')}`)
    const broad = profiles.filter(
      name => (readJson<any>(posix.join(projectsDir, name, 'project.json')) ?? {}).feishu?.otherChats === 'mentions',
    )
    if (broad.length > 1) dupes.push(`「所有群 @」被多个 profile 同时开启：${broad.join('、')}`)
    const dtBroad = profiles.filter(
      name => (readJson<any>(posix.join(projectsDir, name, 'project.json')) ?? {}).dingtalk?.otherChats === 'mentions',
    )
    if (dtBroad.length > 1) dupes.push(`「钉钉所有群 @」被多个 profile 同时开启：${dtBroad.join('、')}`)
    add(
      'scope-conflicts',
      '来源作用域冲突',
      dupes.length ? 'fail' : 'ok',
      dupes.length ? `多个 profile 抢同一资源：${dupes.join('；')}` : '每个 profile 独占仓库 / 群 / clone 目录',
    )
  }

  if (!options.perProfile) {
    add('profiles', 'profile 数量', profiles.length ? 'ok' : 'warn', profiles.join(', ') || '还没有 profile')
  }

  for (const name of profiles) {
    if (options.perProfile && options.only && name !== options.only) continue
    if (!options.perProfile) break
    const projectDir = posix.join(projectsDir, name)
    const overlayPath = posix.join(projectDir, 'machine.patch.yml')
    if (!rtExists(overlayPath)) {
      add(`p:${name}:overlay`, `${name} · 机器覆盖层`, 'fail', `${overlayPath} 不存在`)
      continue
    }
    const overlay = rtReadText(overlayPath)
    const port = Number(/^\s*port:\s*(\d+)/m.exec(overlay)?.[1])
    const stateDir = /^\s*stateDir:\s*(.+)$/m.exec(overlay)?.[1]?.trim()
    const sessionsDir = /session-persistence-jsonl[\s\S]*?root:\s*(.+)$/m.exec(overlay)?.[1]?.trim()
    const storagesDir = /storage-json[\s\S]*?root:\s*(.+)$/m.exec(overlay)?.[1]?.trim()
    const feishuOn = /- id:\s*dsh-superagent-feishu\s*\n\s*disabled:\s*false/.test(overlay)
    const dingtalkOn = /- id:\s*dsh-superagent-dingtalk\s*\n\s*disabled:\s*false/.test(overlay)

    add(`p:${name}:port`, `${name} · 端口`, port ? 'ok' : 'fail', port ? String(port) : '覆盖层里没有端口')
    add(
      `p:${name}:statedir`,
      `${name} · 状态目录`,
      stateDir && rtExists(stateDir) ? 'ok' : 'fail',
      stateDir ? `${stateDir}${rtExists(stateDir) ? '' : ' （不存在）'}` : '未配置',
    )
    for (const [label, dir] of [
      ['会话目录', sessionsDir],
      ['工作区登记目录', storagesDir],
    ] as const) {
      if (!dir) continue
      add(
        `p:${name}:${label}`,
        `${name} · ${label}`,
        rtExists(dir) ? 'ok' : 'fail',
        `${dir}${rtExists(dir) ? '' : ' （不存在）'}`,
      )
    }

    const workerBin = stateDir ? posix.join(stateDir, 'worker-bin') : undefined
    const shims = workerBin ? listDir(workerBin).filter(e => e.isFile()).map(e => e.name) : []
    add(
      `p:${name}:shims`,
      `${name} · 命令垫片`,
      shims.includes('gh') ? 'ok' : 'warn',
      shims.length ? shims.join(', ') : '没有 worker-bin（首次启动后生成）',
    )

    const project = readJson<any>(posix.join(projectDir, 'project.json'))
    const [diskUsed, client, access] = await Promise.all([
      stateDir ? du(stateDir, env) : Promise.resolve('?'),
      port ? management(port, logs).catch(() => undefined) : Promise.resolve(undefined),
      project?.repo && loggedIn
        ? run(posix.join(paths.bin, 'gh-agent'), ['api', `repos/${project.repo}`, '--jq', '.permissions.push'], 20_000, env)
        : Promise.resolve(null),
    ])

    add(`p:${name}:disk`, `${name} · 状态库体积`, 'ok', diskUsed)

    const state = client ? await client.get('state').catch(() => undefined) : undefined
    if (!state) {
      const busy = Boolean(port && listening.has(port))
      add(
        `p:${name}:service`,
        `${name} · 服务`,
        'fail',
        `端口 ${port ?? '?'} 的管理 API 没有响应${busy ? '（端口仍被监听：可能有残留进程）' : ''}`,
        busy ? `ss -ltnp | grep :${port}` : undefined,
      )
    } else {
      const runtimeState = state.health?.runtime?.state
      add(
        `p:${name}:service`,
        `${name} · 服务`,
        runtimeState === 'ready' ? 'ok' : 'warn',
        `runtime=${runtimeState} · setup=${state.setup?.problem?.code ?? 'ok'} · github=${state.health?.github?.state ?? '—'}${feishuOn ? ` · feishu=${state.health?.feishu?.state ?? '—'}` : ''}${dingtalkOn ? ` · dingtalk=${state.health?.dingtalk?.state ?? '—'}` : ''}`,
      )
      const errors = Object.entries(state.errors ?? {})
      if (errors.length)
        add(`p:${name}:errors`, `${name} · 组件错误`, 'fail', errors.map(([k, v]) => `${k}: ${v}`).join('; '))
      if (!state.masterId) add(`p:${name}:master`, `${name} · 主会话`, 'warn', '没有 masterId')
    }

    if (project?.repo) {
      if (access) {
        add(
          `p:${name}:repo`,
          `${name} · 仓库写权限`,
          access.stdout === 'true' ? 'ok' : 'fail',
          `${project.repo} → push=${access.stdout || '?'}`,
          '把机器人账号邀请为协作者并接受邀请',
        )
      }
      const clone = project.clone
      if (clone) {
        add(
          `p:${name}:clone`,
          `${name} · 基线 clone`,
          rtExists(posix.join(clone, '.git')) ? 'ok' : 'fail',
          `${clone}${rtExists(posix.join(clone, '.git')) ? '' : ' （不存在）'}`,
        )
      }
    }

    if (feishuOn) {
      const botConfig = posix.join(RUNTIME_HOME, '.lark-cli-dsh-superagent', 'config.json')
      add(
        `p:${name}:feishu-bot`,
        `${name} · 飞书 bot 配置`,
        rtExists(botConfig) ? 'ok' : 'fail',
        rtExists(botConfig) ? botConfig : '还没有 robot-only 配置',
        'printf %s "$SECRET" | lark-cli config init --app-id cli_xxx --app-secret-stdin',
      )
    }

    if (sessionsDir && rtExists(sessionsDir)) {
      const dangling = danglingSessionCwds(sessionsDir)
      add(
        `p:${name}:sessions`,
        `${name} · 会话目录一致性`,
        dangling.length ? 'warn' : 'ok',
        dangling.length ? `${dangling.length} 个会话的 cwd 目录已不存在（搬过目录？）` : '全部可解析',
      )
    }

    if (storagesDir) {
      const registry = readJson<any>(posix.join(storagesDir, 'workspace.json'))
      const wsPaths: string[] = Object.values(registry?.tables?.workspaces ?? {}).map((ws: any) => ws.path)
      const missing = wsPaths.filter(path => !rtExists(path))
      if (wsPaths.length) {
        add(
          `p:${name}:workspaces`,
          `${name} · 工作区登记`,
          missing.length ? 'warn' : 'ok',
          missing.length ? `指向已删目录：${missing.map(p => p.replace(runtime, '~')).join(', ')}` : `${wsPaths.length} 个工作区可解析`,
        )
      }
    }
  }

  const summary = {
    ok: checks.filter(c => c.status === 'ok').length,
    warn: checks.filter(c => c.status === 'warn').length,
    fail: checks.filter(c => c.status === 'fail').length,
  }
  return { checkedAt: new Date().toISOString(), summary, checks }
}
