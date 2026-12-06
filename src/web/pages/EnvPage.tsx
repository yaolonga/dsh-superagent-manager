import type {
  BootstrapJobState,
  CatalogResponse,
  CheckItem,
  DoctorResponse,
  IdentityResponse,
  OverviewResponse,
  PlatformInfoResponse,
  ProxyConfigResponse,
  ProxyTestResponse,
  UpdatesResponse,
} from '@shared/types'
import { useEffect, useRef, useState } from 'react'
import { client, copyToClipboard } from '../api/client'

const withUpdateWarning = (message: string, warning?: string) =>
  warning ? `${message}；注意：${warning}` : message

interface EnvPageProps {
  initialTab: 'doctor' | 'bootstrap' | 'updates'
  doctor: DoctorResponse | null
  platform: PlatformInfoResponse | null
  overview: OverviewResponse | null
  catalog: CatalogResponse | null
  identities: IdentityResponse | null
  updates: UpdatesResponse | null
  onDoctorLoaded: (d: DoctorResponse) => void
  onPlatformLoaded: (p: PlatformInfoResponse) => void
  onIdentityLoaded: (i: IdentityResponse) => void
  onUpdatesLoaded: (u: UpdatesResponse) => void
  onMarkPendingRestart: (names: string[], reason: string) => void
  onRemoveProfile: (name: string) => void
  onToast: (msg: string, err?: boolean) => void
  onConfirm: (opts: {
    title: string
    message: string
    confirmLabel?: string
    danger?: boolean
  }) => Promise<boolean>
}

export function EnvPage({
  initialTab,
  doctor,
  platform,
  overview,
  catalog,
  identities,
  updates,
  onDoctorLoaded,
  onPlatformLoaded,
  onIdentityLoaded,
  onUpdatesLoaded,
  onMarkPendingRestart,
  onRemoveProfile,
  onToast,
  onConfirm,
}: EnvPageProps) {
  const [tab, setTab] = useState<'doctor' | 'bootstrap' | 'updates'>(initialTab)
  const [busyDoctor, setBusyDoctor] = useState(false)
  const [busyUpdates, setBusyUpdates] = useState(false)
  const [applyingSa, setApplyingSa] = useState(false)
  const [editingRepos, setEditingRepos] = useState(false)
  const [mgrRepoInput, setMgrRepoInput] = useState('')
  const [saRepoInput, setSaRepoInput] = useState('')
  const [saBranchInput, setSaBranchInput] = useState('')
  const [bootJob, setBootJob] = useState<BootstrapJobState | null>(null)
  const [bootWithLark, setBootWithLark] = useState(true)
  const [startingBoot, setStartingBoot] = useState(false)
  const [proxyCfg, setProxyCfg] = useState<ProxyConfigResponse | null>(null)
  const [proxyInput, setProxyInput] = useState('')
  const [savingProxy, setSavingProxy] = useState(false)
  const [testingProxy, setTestingProxy] = useState(false)
  const [proxyTestRes, setProxyTestRes] = useState<ProxyTestResponse | null>(null)
  const bootLogRef = useRef<HTMLPreElement | null>(null)

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    if (tab === 'doctor' && !doctor) {
      client
        .doctor()
        .then(onDoctorLoaded)
        .catch((e) => onToast(e.message, true))
    }
    if (tab === 'bootstrap') {
      if (!platform)
        client
          .platform()
          .then(onPlatformLoaded)
          .catch((e) => onToast(e.message, true))
      if (!identities)
        client
          .identity()
          .then(onIdentityLoaded)
          .catch(() => {})
      client
        .latestBootstrapJob()
        .then((res) => {
          if (res.job) setBootJob(res.job)
        })
        .catch(() => {})
      client
        .proxyConfig()
        .then((res) => {
          setProxyCfg(res)
          setProxyInput(res.url || '')
        })
        .catch(() => {})
    }
    if (tab === 'updates' && !updates) {
      setBusyUpdates(true)
      client
        .updates(false)
        .then(onUpdatesLoaded)
        .catch((e) => onToast(e.message, true))
        .finally(() => setBusyUpdates(false))
    }
  }, [tab])

  useEffect(() => {
    if (!bootJob || bootJob.status !== 'running') return
    const timer = window.setInterval(async () => {
      try {
        const next = await client.readBootstrapJob(bootJob.id)
        setBootJob(next)
        if (bootLogRef.current) {
          bootLogRef.current.scrollTop = bootLogRef.current.scrollHeight
        }
        if (next.status !== 'running') {
          clearInterval(timer)
          if (next.status === 'done') {
            onToast('运行环境初始化完成')
            client.platform().then(onPlatformLoaded).catch(() => {})
            client.doctor().then(onDoctorLoaded).catch(() => {})
            client.updates(true).then(onUpdatesLoaded).catch(() => {})
          } else {
            onToast('初始化过程中出现错误，请查看下方日志', true)
          }
        }
      } catch {
        /* keep polling */
      }
    }, 1200)
    return () => clearInterval(timer)
  }, [bootJob?.id, bootJob?.status])

  const handleSaveProxy = async () => {
    setSavingProxy(true)
    try {
      const next = await client.saveProxyConfig({ url: proxyInput.trim() })
      setProxyCfg(next)
      setProxyInput(next.url || '')
      setProxyTestRes(null)
      onToast(next.url ? `代理已保存：${next.url}` : '已清除自定义代理')
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setSavingProxy(false)
    }
  }

  const handleTestProxy = async () => {
    setTestingProxy(true)
    setProxyTestRes(null)
    try {
      const res = await client.testProxy(proxyInput.trim() || undefined)
      setProxyTestRes(res)
      onToast(res.detail, !res.ok)
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setTestingProxy(false)
    }
  }

  const handleStartBootstrap = async () => {
    setStartingBoot(true)
    try {
      const job = await client.startBootstrap(bootWithLark)
      setBootJob(job)
      onToast('已启动环境初始化，请查看实时日志…')
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setStartingBoot(false)
    }
  }

  const recheckUpdates = async () => {
    setBusyUpdates(true)
    try {
      onUpdatesLoaded(await client.updates(true))
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusyUpdates(false)
    }
  }

  const openRepoEditor = () => {
    setMgrRepoInput(updates?.manager.repo ?? '')
    setSaRepoInput(updates?.superagent.repo ?? '')
    setSaBranchInput(updates?.superagent.branch ?? 'master')
    setEditingRepos(true)
  }

  const saveRepos = async () => {
    setBusyUpdates(true)
    try {
      await client.saveUpdateConfig({
        managerRepo: mgrRepoInput.trim() || null,
        superagentRepo: saRepoInput.trim() || null,
        superagentBranch: saBranchInput.trim() || null,
      })
      setEditingRepos(false)
      onUpdatesLoaded(await client.updates(true))
      onToast('更新源仓库配置已保存')
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusyUpdates(false)
    }
  }

  const handleApplySuperagent = async (tag?: string) => {
    const target = tag || updates?.superagent.latest?.tag
    if (!target) return
    const yes = await onConfirm({
      title: `更新 DSH SuperAgent 插件到 ${target}`,
      message:
        '将拉取该 GitHub Release 标签、校验 DSH 版本兼容性并按需安装依赖与构建。构建失败会自动回滚，成功后不会自动重启正在运行的 profile。',
      confirmLabel: '开始更新',
    })
    if (!yes) return
    setApplyingSa(true)
    try {
      onToast(`正在更新 DSH SuperAgent 插件到 ${target}…`)
      const res = await client.applySuperagentUpdate(target)
      if (!res.ok) {
        onToast(res.error || '更新失败', true)
      } else {
        if (res.needRestart && res.runningProfiles.length) {
          onMarkPendingRestart(res.runningProfiles, `DSH SuperAgent 插件已更新到 ${res.to}`)
        }
        onToast(withUpdateWarning(
          res.runningProfiles.length
            ? `已更新到 ${res.to}，请按需手动重启运行中的 profile 使新版本生效`
            : `DSH SuperAgent 插件已更新到 ${res.to}`,
          res.error,
        ))
        onUpdatesLoaded(await client.updates(true))
      }
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setApplyingSa(false)
    }
  }

  const handlePullSuperagentSource = async () => {
    const branch = updates?.superagent.branch || 'master'
    const yes = await onConfirm({
      title: `从源码分支 ${branch} 拉取并构建 DSH SuperAgent`,
      message:
        `将从 ${updates?.superagent.repo || 'origin'} 的 ${branch} 分支拉取最新源码、校验 DSH 版本兼容性并按需安装依赖与构建。构建失败会自动回滚，完成后不会自动重启正在运行的 profile，请自行按需重启。`,
      confirmLabel: '拉取并构建',
    })
    if (!yes) return
    setApplyingSa(true)
    try {
      onToast(`正在从 ${branch} 拉取源码并构建…`)
      const res = await client.pullSuperagentSource(branch)
      if (!res.ok) {
        onToast(res.error || '源码更新失败', true)
      } else {
        if (res.needRestart && res.runningProfiles.length) {
          onMarkPendingRestart(res.runningProfiles, `DSH SuperAgent 已从源码更新到 ${res.to}`)
        }
        onToast(withUpdateWarning(
          res.runningProfiles.length
            ? `已从源码构建更新到 ${res.to}，请按需手动重启相关 profile 生效`
            : `DSH SuperAgent 已从源码构建更新到 ${res.to}`,
          res.error,
        ))
        onUpdatesLoaded(await client.updates(true))
      }
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setApplyingSa(false)
    }
  }

  const handleRollbackSuperagent = async () => {
    const prev = updates?.superagent.previousTag || updates?.superagent.previousCommit?.slice(0, 7)
    if (!prev) return
    const yes = await onConfirm({
      title: `回滚 DSH SuperAgent 插件到 ${prev}`,
      message: '将把 bundles/dsh-superagent 切回更新前的版本并重新构建，不会自动重启正在运行的 profile。',
      confirmLabel: '回滚',
      danger: true,
    })
    if (!yes) return
    setApplyingSa(true)
    try {
      onToast(`正在回滚 DSH SuperAgent 插件到 ${prev}…`)
      const res = await client.rollbackSuperagent()
      if (!res.ok) {
        onToast(res.error || '回滚失败', true)
        return
      }
      if (res.runningProfiles.length) {
        onMarkPendingRestart(res.runningProfiles, `DSH SuperAgent 插件已回滚到 ${res.to}`)
      }
      onToast(withUpdateWarning(`已回滚到 ${res.to}，重启相关 profile 后生效`, res.error))
      onUpdatesLoaded(await client.updates(true))
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setApplyingSa(false)
    }
  }

  const rerunDoctor = async () => {
    setBusyDoctor(true)
    try {
      onDoctorLoaded(await client.doctor())
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusyDoctor(false)
    }
  }

  const pruneArchive = async () => {
    const yes = await onConfirm({
      title: '清理 7 天前归档',
      message: '会永久删除 _archive/removed-profiles/ 中超过 7 天的已删除 profile 归档目录。',
      confirmLabel: '清理',
      danger: true,
    })
    if (!yes) return
    try {
      const res = await client.pruneArchive(7)
      onToast(`已清理 ${res.removed} 个旧归档，保留 ${res.kept} 个`)
      onDoctorLoaded(await client.doctor())
    } catch (error: any) {
      onToast(error.message, true)
    }
  }

  const renderDoctorAction = (check: CheckItem) => {
    if (check.status === 'ok') return null
    if (
      check.id === 'runtime-node' ||
      check.id === 'runtime-dsh' ||
      check.id === 'runtime-pnpm' ||
      check.id === 'runtime-gh' ||
      check.id === 'runtime-lark' ||
      check.id === 'runtime-superagent-bundle'
    ) {
      return (
        <button type="button" className="sm" onClick={() => setTab('bootstrap')}>
          去一键初始化
        </button>
      )
    }
    if (check.id === 'runtime-tmux' || check.id === 'runtime-python' || check.id === 'runtime-git') {
      const pkg = check.id === 'runtime-tmux' ? 'tmux' : check.id === 'runtime-python' ? 'python3' : 'git'
      return (
        <button
          type="button"
          className="sm"
          onClick={async () => {
            await copyToClipboard(`sudo apt-get install -y ${pkg}`)
            onToast(`已复制安装命令：sudo apt-get install -y ${pkg}`)
          }}
        >
          复制安装命令
        </button>
      )
    }
    if (check.id === 'gh-agent')
      return (
        <a className="btn sm" href="#/g/identity">
          去登录
        </a>
      )
    if (check.id === 'models-keys' || check.id === 'models-default') {
      return (
        <a className="btn sm" href="#/g/models">
          去配置
        </a>
      )
    }
    if (check.id === 'disk-archive') {
      return (
        <button type="button" className="sm" onClick={pruneArchive}>
          清理 7 天前归档
        </button>
      )
    }
    if (check.id === 'orphan-profiles') {
      const orphans = (overview?.profiles ?? []).filter((p) => p.orphan)
      return orphans.map((p) => (
        <button key={p.name} type="button" className="sm danger" onClick={() => onRemoveProfile(p.name)}>
          归档清理 {p.name}
        </button>
      ))
    }
    return null
  }

  const renderDoctorBody = () => {
    if (!doctor) return <div className="skeleton">正在检查环境…</div>
    const groups: [string, (c: CheckItem) => boolean][] = [
      ['运行环境', (c) => c.id.startsWith('runtime-')],
      ['身份与模型', (c) => c.id.startsWith('gh-') || c.id.startsWith('models-')],
      [
        '磁盘与完整性',
        (c) => c.id.startsWith('disk-') || c.id === 'orphan-profiles' || c.id === 'scope-conflicts',
      ],
      ['profile', (c) => c.id.startsWith('p:') || c.id === 'profiles'],
    ]
    const matched = new Set<string>()
    const grouped: [string, CheckItem[]][] = groups.map(([title, pick]) => {
      const items = doctor.checks.filter((c) => {
        if (matched.has(c.id) || !pick(c)) return false
        matched.add(c.id)
        return true
      })
      return [title, items]
    })
    const rest = doctor.checks.filter((c) => !matched.has(c.id))
    if (rest.length) grouped.push(['其他', rest])

    return (
      <>
        <div className="tiles">
          <div className="tile">
            <div className="k">通过</div>
            <div className="v">{doctor.summary.ok}</div>
            <div className="d">ok</div>
          </div>
          <div className="tile">
            <div className="k">注意</div>
            <div className="v">{doctor.summary.warn}</div>
            <div className="d">warn</div>
          </div>
          <div className="tile">
            <div className="k">失败</div>
            <div className="v">{doctor.summary.fail}</div>
            <div className="d">fail</div>
          </div>
          <div className="tile">
            <div className="k">检查时间</div>
            <div className="v">{new Date(doctor.checkedAt).toLocaleTimeString('zh-CN')}</div>
            <div className="d">本地时间</div>
          </div>
        </div>
        <div className="card">
          <div className="row" style={{ marginBottom: 6 }}>
            <h2 style={{ margin: 0 }}>检查项</h2>
            <span style={{ flex: 1 }} />
            <button type="button" disabled={busyDoctor} onClick={rerunDoctor}>
              {busyDoctor ? '检查中…' : '重新检查'}
            </button>
          </div>
          {grouped.map(([title, items]) =>
            items.length ? (
              <div key={title}>
                <div className="section" style={{ paddingLeft: 0 }}>
                  {title}
                </div>
                {items.map((check) => {
                  const action = renderDoctorAction(check)
                  return (
                    <div key={check.id} className={`check ${check.status}`}>
                      <span className={`dot ${check.status}`} />
                      <span className="title">{check.title}</span>
                      <span className="detail">
                        {check.detail}{' '}
                        <span className={`tag ${check.status}`}>
                          {check.status === 'ok' ? '通过' : check.status === 'warn' ? '注意' : '失败'}
                        </span>
                        {action ? <span className="check-actions">{action}</span> : null}
                      </span>
                      {check.hint ? <span className="hint">{check.hint}</span> : null}
                    </div>
                  )
                })}
              </div>
            ) : null,
          )}
        </div>
      </>
    )
  }

  const renderBootstrapBody = () => {
    if (!platform) return <div className="skeleton">正在检测平台…</div>
    const shared = catalog?.providers?.default ?? overview?.models
    const modelReady = Boolean(shared?.provider && shared?.model)
    const ghReady = identities?.github.loggedIn === true
    const fsReady = identities?.feishu.botReady === true
    const profCount = (overview?.profiles ?? []).length
    const dlCount = catalog?.downloaded?.length ?? 0
    const root = platform.runtime || '~/.dsh-superagent-manager'

    const guideSteps = [
      {
        done: Boolean(platform.inWsl || platform.platform === 'linux' || platform.platform === 'darwin'),
        title: platform.inWsl ? 'WSL2（Windows 底层运行环境）' : '本机运行环境（Linux / macOS）',
        detail: platform.inWsl
          ? `当前运行在 WSL（${platform.distro || 'Linux'}）`
          : `当前运行在本机 ${platform.platform}，无需 WSL`,
        action: null,
      },
      {
        done: Boolean(platform.steps.find((s) => s.id === 'node')?.done),
        title: '安装独立运行时与工具链',
        detail: (
          <span className="row" style={{ gap: 4 }}>
            {platform.binaries.map((b) => (
              <span key={b.bin} className={`tag ${b.ok ? 'ok' : 'warn'}`}>
                {b.bin} {b.ok ? '✓' : '未装'}
              </span>
            ))}
          </span>
        ),
        action: null,
      },
      {
        done: modelReady,
        title: '配置共享默认模型与 API Key',
        detail: modelReady ? `当前默认：${shared?.provider} / ${shared?.model}` : '尚未设置默认模型或密钥',
        action: (
          <a className="btn sm" href="#/g/models">
            去配置模型
          </a>
        ),
      },
      {
        done: ghReady,
        title: '登录机器人身份（GitHub 必选 / 飞书可选）',
        detail: identities
          ? `GitHub：${ghReady ? `已登录 ${identities.github.login}` : '未登录'} · 飞书：${fsReady ? '已就绪' : '未就绪（可选）'}`
          : '检查中…',
        action: (
          <a className="btn sm" href="#/g/identity">
            去配置身份
          </a>
        ),
      },
      {
        done: dlCount > 0,
        title: '准备本地插件库',
        detail: `已下载 ${dlCount} 个插件，新建 profile 时可直接勾选安装`,
        action: (
          <a className="btn sm" href="#/g/plugins">
            管理插件
          </a>
        ),
      },
      {
        done: profCount > 0,
        title: '创建并启动第一个 profile',
        detail: profCount ? `已有 ${profCount} 个 profile` : '为每个代码仓库创建独立 profile',
        action: profCount ? (
          <a className="btn sm" href="#/g/overview">
            去总览
          </a>
        ) : (
          <a className="btn sm primary" href="#/g/new">
            新建 profile
          </a>
        ),
      },
    ]

    const doneCount = guideSteps.filter((s) => s.done).length
    const cmds = [
      ...(platform.inWsl
        ? [
            {
              title: '首次安装（Windows 管理员 PowerShell + WSL）',
              code: `# 1. Windows 管理员 PowerShell 安装 WSL2（如已安装可跳过）\nwsl --install -d Ubuntu-22.04\n\n# 2. 进入 WSL，初始化独立运行根与工具链\nbash scripts/init.sh`,
            },
          ]
        : [
            {
              title: '首次安装（本机终端）',
              code: `# 初始化独立运行根与工具链（幂等，可重复执行）\nbash scripts/init.sh`,
            },
          ]),
      {
        title: '日常构建与启动（宿主机）',
        code: `npm run build\nnpm start`,
      },
      {
        title: '按需补装飞书 CLI（仅启用飞书来源时需要）',
        code: `${root}/toolchain/node/bin/npm install --global --prefix ${root}/toolchain/lark @larksuite/cli`,
      },
    ]

    const dirs = [
      ['config/', '全局配置：config.json、env.local（API 密钥）、models.patch.yml（共享模型）'],
      [
        'data/projects/<name>/',
        '每个 profile 的独立数据：project.json、machine.patch.yml、repo/（基线仓库）、state/',
      ],
      ['dsh-home/', '独立隔离的 DSH_HOME（profiles、插件依赖与运行状态）'],
      ['logs/', '管理台日志 manager.log'],
      ['_archive/removed-profiles/', '已删除 profile 的自动归档目录'],
    ]

    return (
      <>
        <div className="tiles">
          <div className="tile">
            <div className="k">上手进度</div>
            <div className="v">
              {doneCount} / {guideSteps.length}
            </div>
            <div className="d">{doneCount === guideSteps.length ? '全部就绪' : '按下方清单完成'}</div>
          </div>
          <div className="tile">
            <div className="k">运行平台</div>
            <div className="v">
              {platform.inWsl ? `WSL${platform.distro ? ` · ${platform.distro}` : ''}` : platform.platform}
            </div>
            <div className="d">{platform.inWsl ? 'Windows 宿主机 + WSL 运行时' : '原生运行'}</div>
          </div>
          <div className="tile">
            <div className="k">Node</div>
            <div className="v">{platform.checks.find((c) => c.id === 'node')?.value ?? '—'}</div>
            <div className="d">工具链自带</div>
          </div>
          <div className="tile">
            <div className="k">解压能力</div>
            <div className="v">内置</div>
            <div className="d">纯 Node zip / tar.gz</div>
          </div>
        </div>

        <div className="card">
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>网络代理配置</h2>
            {proxyCfg ? (
              <span className={`tag ${proxyCfg.effective ? 'ok' : ''}`}>
                {proxyCfg.source === 'config'
                  ? '已配置（界面）'
                  : proxyCfg.source === 'env'
                    ? '环境变量生效中'
                    : proxyCfg.source === 'wsl-gateway'
                      ? 'WSL 自动探测'
                      : '未配置'}
              </span>
            ) : null}
            <span style={{ flex: 1 }} />
            <button type="button" className="sm" disabled={testingProxy || savingProxy} onClick={handleTestProxy}>
              {testingProxy ? '测试中…' : '测试 GitHub 连通性'}
            </button>
            <button
              type="button"
              className="primary sm"
              disabled={savingProxy || testingProxy}
              onClick={handleSaveProxy}
            >
              {savingProxy ? '保存中…' : '保存代理'}
            </button>
          </div>
          <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
            用于一键初始化、GitHub 机器人登录、插件下载与版本更新检测（保存后立即生效，无需重启管理台；留空保存可清除）。
          </div>
          <div className="row" style={{ gap: 8 }}>
            <input
              value={proxyInput}
              onChange={(e) => setProxyInput(e.target.value)}
              placeholder="请输入代理地址（支持 http://、https://、socks5://）"
            />
          </div>
          {proxyTestRes ? (
            <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
              <span className={`tag ${proxyTestRes.ok ? 'ok' : 'fail'}`} style={{ marginRight: 6 }}>
                {proxyTestRes.ok ? '连通' : '失败'}
              </span>
              {proxyTestRes.detail}
              {proxyTestRes.proxy ? `（代理：${proxyTestRes.proxy}）` : '（直连）'}
            </div>
          ) : null}
        </div>

        <div className="card">
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>一键初始化运行环境</h2>
            {bootJob?.status === 'running' ? (
              <span className="tag warn">
                <span className="spinner" style={{ marginRight: 6 }} />
                执行中
              </span>
            ) : bootJob?.status === 'done' ? (
              <span className="tag ok">最近一次已完成</span>
            ) : bootJob?.status === 'failed' ? (
              <span className="tag fail">最近一次失败</span>
            ) : platform.binaries.every((b) => b.ok) ? (
              <span className="tag ok">工具链已就绪</span>
            ) : (
              <span className="tag warn">有缺失项</span>
            )}
            <span style={{ flex: 1 }} />
            <button
              type="button"
              className={platform.binaries.every((b) => b.ok) ? '' : 'primary'}
              disabled={
                startingBoot ||
                bootJob?.status === 'running' ||
                (platform.platform === 'win32' && !platform.distro)
              }
              onClick={handleStartBootstrap}
            >
              {bootJob?.status === 'running'
                ? '初始化中…'
                : platform.binaries.every((b) => b.ok)
                  ? '检查并补齐运行环境（幂等）'
                  : '一键初始化运行环境'}
            </button>
          </div>
          <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
            自动创建运行目录、安装内置 Node / DSH CLI / pnpm / GitHub CLI、拉取并构建 DSH SuperAgent
            插件、生成全部命令垫片。操作完全幂等，已装好的组件会自动跳过。
          </div>
          {platform.platform === 'win32' && !platform.distro ? (
            <div className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
              尚未检测到 WSL2，请先以管理员身份打开 Windows PowerShell 执行{' '}
              <code className="mono">wsl --install -d Ubuntu-22.04</code> 并完成 Ubuntu 初始化后再点击上方按钮。
            </div>
          ) : (
            <label className="row" style={{ fontSize: 13, gap: 6, cursor: 'pointer', userSelect: 'none' }}>
              <input
                type="checkbox"
                checked={bootWithLark}
                disabled={bootJob?.status === 'running'}
                onChange={(e) => setBootWithLark(e.target.checked)}
              />
              <span>同时安装飞书 CLI（@larksuite/cli，仅启用飞书来源时需要）</span>
            </label>
          )}
          {bootJob ? (
            <pre
              ref={bootLogRef}
              style={{
                marginTop: 12,
                maxHeight: 280,
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
                fontSize: 12,
              }}
            >
              {bootJob.log || '正在启动初始化脚本…'}
            </pre>
          ) : null}
        </div>

        <div className="card">
          <h2>从零到就绪（上手清单）</h2>
          <table>
            <thead>
              <tr>
                <th>状态</th>
                <th>步骤</th>
                <th>当前情况</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {guideSteps.map((step, i) => (
                <tr key={step.title}>
                  <td>
                    {step.done ? (
                      <span className="tag ok">已完成</span>
                    ) : (
                      <span className="tag">第 {i + 1} 步</span>
                    )}
                  </td>
                  <td>{step.title}</td>
                  <td className="muted">{step.detail}</td>
                  <td style={{ textAlign: 'right' }}>{step.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h2>常用命令</h2>
          {cmds.map((item) => (
            <div key={item.title} style={{ marginBottom: 12 }}>
              <div className="row" style={{ marginBottom: 6 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  {item.title}
                </span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  className="sm"
                  onClick={async () => {
                    await copyToClipboard(item.code)
                    onToast('已复制')
                  }}
                >
                  复制
                </button>
              </div>
              <pre>{item.code}</pre>
            </div>
          ))}
        </div>

        <div className="card">
          <div className="card-head">
            <h2>运行目录速查</h2>
            <span className="spacer" />
            <button
              type="button"
              className="sm"
              onClick={async () => {
                await copyToClipboard(root)
                onToast('已复制根目录路径')
              }}
            >
              复制根目录路径
            </button>
          </div>
          <div className="muted mono" style={{ fontSize: 12, marginBottom: 10 }}>
            {root}
          </div>
          <dl className="kv">
            {dirs.map(([dir, desc]) => (
              <div key={dir} style={{ display: 'contents' }}>
                <dt className="mono">{dir}</dt>
                <dd style={{ fontFamily: 'var(--dsw-font-family)' }}>{desc}</dd>
              </div>
            ))}
          </dl>
        </div>
      </>
    )
  }

  const renderReleaseChangelog = (
    releases: { tag: string; name: string; url: string; publishedAt: string | null; body: string; prerelease?: boolean }[],
    defaultOpenLatest: boolean,
    onInstallTag?: (tag: string) => void,
  ) => {
    if (!releases.length) return null
    const [latest, ...history] = releases
    return (
      <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
        {latest ? (
          <details
            open={defaultOpenLatest}
            style={{
              border: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,.2))',
              borderRadius: 8,
              padding: '8px 12px',
            }}
          >
            <summary style={{ cursor: 'pointer', fontWeight: 500, userSelect: 'none' }}>
              最新更新日志：{latest.name || latest.tag}
              {latest.prerelease ? <span className="tag" style={{ marginLeft: 6 }}>预发布</span> : null}
              {latest.publishedAt ? (
                <span className="muted" style={{ fontWeight: 400, fontSize: 12, marginLeft: 8 }}>
                  {new Date(latest.publishedAt).toLocaleString('zh-CN')}
                </span>
              ) : null}
            </summary>
            <div style={{ marginTop: 8 }}>
              <div className="row" style={{ marginBottom: 6 }}>
                <span className="muted mono" style={{ fontSize: 12 }}>
                  {latest.tag}
                </span>
                <span style={{ flex: 1 }} />
                <a className="btn sm" href={latest.url} target="_blank" rel="noreferrer">
                  在 GitHub 查看
                </a>
              </div>
              <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                {latest.body || '该版本未填写更新说明'}
              </pre>
            </div>
          </details>
        ) : null}

        {history.length ? (
          <details
            style={{
              border: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,.2))',
              borderRadius: 8,
              padding: '8px 12px',
            }}
          >
            <summary style={{ cursor: 'pointer', fontWeight: 500, userSelect: 'none' }}>
              历史版本更新日志（其余 {history.length} 个版本）
            </summary>
            <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
              {history.map((rel) => (
                <details
                  key={rel.tag}
                  style={{
                    borderTop: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,.16))',
                    paddingTop: 8,
                  }}
                >
                  <summary style={{ cursor: 'pointer', fontSize: 13, userSelect: 'none' }}>
                    <span className="mono">{rel.tag}</span>
                    {rel.name && rel.name !== rel.tag ? ` · ${rel.name}` : ''}
                    {rel.prerelease ? <span className="tag" style={{ marginLeft: 6 }}>预发布</span> : null}
                    {rel.publishedAt ? (
                      <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                        {new Date(rel.publishedAt).toLocaleString('zh-CN')}
                      </span>
                    ) : null}
                  </summary>
                  <div style={{ marginTop: 8 }}>
                    <div className="row" style={{ marginBottom: 6 }}>
                      <span style={{ flex: 1 }} />
                      {onInstallTag ? (
                        <button
                          type="button"
                          className="sm"
                          disabled={applyingSa}
                          onClick={() => onInstallTag(rel.tag)}
                        >
                          切换到 {rel.tag}
                        </button>
                      ) : null}
                      <a className="btn sm" href={rel.url} target="_blank" rel="noreferrer">
                        在 GitHub 查看
                      </a>
                    </div>
                    <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                      {rel.body || '该版本未填写更新说明'}
                    </pre>
                  </div>
                </details>
              ))}
            </div>
          </details>
        ) : null}
      </div>
    )
  }

  const renderUpdatesBody = () => {
    if (!updates) return <div className="skeleton">正在通过 GitHub Releases API 检测更新…</div>
    const { manager, superagent } = updates
    const anyUpdate = manager.hasUpdate || superagent.hasUpdate

    return (
      <>
        <div className="tiles">
          <div className="tile">
            <div className="k">管理台版本</div>
            <div className="v">v{manager.currentVersion}</div>
            <div className="d">
              {manager.hasUpdate
                ? `有新版 ${manager.latest?.tag}`
                : manager.latest
                  ? `最新 ${manager.latest.tag}`
                  : manager.repo
                    ? '暂无 Release'
                    : '未配置仓库'}
            </div>
          </div>
          <div className="tile">
            <div className="k">DSH SuperAgent 插件</div>
            <div className="v">{superagent.currentTag || `v${superagent.currentVersion}`}</div>
            <div className="d">
              {superagent.currentCommit ? `commit ${superagent.currentCommit}` : '本地源码'}
              {superagent.hasUpdate ? ` · 有新版 ${superagent.latest?.tag}` : ''}
            </div>
          </div>
          <div className="tile">
            <div className="k">内置 DSH CLI</div>
            <div className="v">{superagent.dshVersion || '—'}</div>
            <div className="d">
              {superagent.enginesDsh ? `要求 ${superagent.enginesDsh}` : '版本墙受保护'}
            </div>
          </div>
          <div className="tile">
            <div className="k">检测时间</div>
            <div className="v">{new Date(updates.checkedAt).toLocaleTimeString('zh-CN')}</div>
            <div className="d">{anyUpdate ? '发现可用更新' : 'GitHub Releases API'}</div>
          </div>
        </div>

        <div className="card">
          <div className="row" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>更新源（GitHub Releases）</h2>
            <span style={{ flex: 1 }} />
            <button type="button" disabled={busyUpdates || applyingSa} onClick={openRepoEditor}>
              配置仓库
            </button>
            <button type="button" disabled={busyUpdates || applyingSa} onClick={recheckUpdates}>
              {busyUpdates ? '检测中…' : '重新检测'}
            </button>
          </div>
          {editingRepos ? (
            <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
              <label style={{ display: 'grid', gap: 4 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  管理台仓库（owner/repo，留空则恢复默认 yaolonga/dsh-superagent-manager）
                </span>
                <input
                  value={mgrRepoInput}
                  onChange={(e) => setMgrRepoInput(e.target.value)}
                  placeholder="例如：yaolonga/dsh-superagent-manager"
                />
              </label>
              <label style={{ display: 'grid', gap: 4 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  DSH SuperAgent 插件更新源（owner/repo，留空则默认读取 origin 或 yaolonga/dsh-superagent-prototype）
                </span>
                <input
                  value={saRepoInput}
                  onChange={(e) => setSaRepoInput(e.target.value)}
                  placeholder="例如：yaolonga/dsh-superagent-prototype"
                />
              </label>
              <label style={{ display: 'grid', gap: 4 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  DSH SuperAgent 源码分支（用于源码拉取构建更新，默认 master）
                </span>
                <input
                  value={saBranchInput}
                  onChange={(e) => setSaBranchInput(e.target.value)}
                  placeholder="master"
                />
              </label>
              <div className="row">
                <button type="button" className="primary" disabled={busyUpdates} onClick={saveRepos}>
                  保存并检测
                </button>
                <button type="button" onClick={() => setEditingRepos(false)}>
                  取消
                </button>
              </div>
            </div>
          ) : (
            <dl className="kv">
              <div style={{ display: 'contents' }}>
                <dt>管理台更新源</dt>
                <dd className="mono">{manager.repo || '未配置（点击「配置仓库」填入 owner/repo）'}</dd>
              </div>
              <div style={{ display: 'contents' }}>
                <dt>DSH SuperAgent 插件更新源</dt>
                <dd className="mono">
                  {superagent.repo || '未检测到 origin'}
                  {superagent.branch ? ` @ ${superagent.branch}` : ''}
                </dd>
              </div>
            </dl>
          )}
        </div>

        <div className="card">
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>DSH SuperAgent 插件</h2>
            {superagent.hasBranchUpdate ? (
              <span className="tag warn">
                源码有新提交 ({superagent.branch || 'master'}@{superagent.remoteCommit})
              </span>
            ) : null}
            {superagent.hasUpdate ? (
              <span className="tag warn">Release 可更新至 {superagent.latest?.tag}</span>
            ) : superagent.latest ? (
              <span className="tag ok">Release 已是最新</span>
            ) : (
              <span className="tag">暂无 Release</span>
            )}
            <span style={{ flex: 1 }} />
            {superagent.previousCommit ? (
              <button
                type="button"
                className="sm"
                disabled={applyingSa}
                onClick={handleRollbackSuperagent}
              >
                回滚上一版（{superagent.previousTag || superagent.previousCommit.slice(0, 7)}）
              </button>
            ) : null}
            <button
              type="button"
              className={superagent.hasBranchUpdate ? 'primary sm' : 'sm'}
              disabled={applyingSa}
              onClick={handlePullSuperagentSource}
              title={`从 ${superagent.repo || 'origin'} 的 ${superagent.branch || 'master'} 分支拉取源码并构建`}
            >
              {applyingSa
                ? '更新中…'
                : `源码拉取构建（${superagent.branch || 'master'}）`}
            </button>
            {superagent.latest?.tag ? (
              <button
                type="button"
                className={superagent.hasUpdate ? 'primary sm' : 'sm'}
                disabled={applyingSa}
                onClick={() => handleApplySuperagent(superagent.latest?.tag)}
              >
                {applyingSa
                  ? '更新中…'
                  : superagent.hasUpdate
                    ? `Release 更新到 ${superagent.latest.tag}`
                    : `重新部署 ${superagent.latest.tag}`}
              </button>
            ) : null}
          </div>
          <div className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
            当前版本：<span className="mono">{superagent.currentTag || `v${superagent.currentVersion}`}</span>
            {superagent.currentCommit ? (
              <>
                {' '}
                (<span className="mono">{superagent.currentCommit}</span>)
              </>
            ) : null}
            {superagent.remoteCommit ? (
              <>
                {' '}
                · 远端 {superagent.branch || 'master'}：<span className="mono">{superagent.remoteCommit}</span>
              </>
            ) : null}
            {superagent.latest?.publishedAt ? (
              <> · 最新 Release：{new Date(superagent.latest.publishedAt).toLocaleString('zh-CN')}</>
            ) : null}
          </div>
          {superagent.error ? <div className="muted">{superagent.error}</div> : null}
          {renderReleaseChangelog(superagent.releases ?? (superagent.latest ? [superagent.latest] : []), superagent.hasUpdate, (tag) =>
            handleApplySuperagent(tag),
          )}
        </div>

        <div className="card">
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>dsh-superagent-manager 管理台</h2>
            {manager.hasUpdate ? (
              <span className="tag warn">发现新版本 {manager.latest?.tag}</span>
            ) : manager.latest ? (
              <span className="tag ok">已是最新</span>
            ) : (
              <span className="tag">{manager.repo ? '暂无 Release' : '未配置仓库'}</span>
            )}
            <span style={{ flex: 1 }} />
            {manager.latest?.url ? (
              <a className="btn sm" href={manager.latest.url} target="_blank" rel="noreferrer">
                查看 Release
              </a>
            ) : null}
          </div>
          <div className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
            当前版本：<span className="mono">v{manager.currentVersion}</span>
            {manager.latest?.publishedAt ? (
              <> · 最新发布：{new Date(manager.latest.publishedAt).toLocaleString('zh-CN')}</>
            ) : null}
          </div>
          {manager.error ? <div className="muted">{manager.error}</div> : null}
          {renderReleaseChangelog(manager.releases ?? (manager.latest ? [manager.latest] : []), manager.hasUpdate)}
          {manager.hasUpdate ? (
            <div style={{ marginTop: 10 }}>
              <div className="row" style={{ marginBottom: 6 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  升级命令（拉取新版并重启管理台）
                </span>
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  className="sm"
                  onClick={async () => {
                    await copyToClipboard('git pull && npm install && npm run build && npm start')
                    onToast('已复制升级命令')
                  }}
                >
                  复制
                </button>
              </div>
              <pre>git pull && npm install && npm run build && npm start</pre>
            </div>
          ) : null}
        </div>
      </>
    )
  }

  return (
    <>
      <div className="tabs">
        <button type="button" className={tab === 'doctor' ? 'active' : ''} onClick={() => setTab('doctor')}>
          环境检查
        </button>
        <button
          type="button"
          className={tab === 'bootstrap' ? 'active' : ''}
          onClick={() => setTab('bootstrap')}
        >
          安装引导
        </button>
        <button type="button" className={tab === 'updates' ? 'active' : ''} onClick={() => setTab('updates')}>
          版本与更新
          {updates && (updates.manager.hasUpdate || updates.superagent.hasUpdate) ? (
            <span className="tag warn" style={{ marginLeft: 6 }}>
              有新版
            </span>
          ) : null}
        </button>
      </div>
      <div className="scroll-pane">
        {tab === 'doctor' ? renderDoctorBody() : tab === 'bootstrap' ? renderBootstrapBody() : renderUpdatesBody()}
      </div>
    </>
  )
}
