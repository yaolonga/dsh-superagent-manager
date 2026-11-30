import type {
  CatalogResponse,
  CheckItem,
  DoctorResponse,
  IdentityResponse,
  OverviewResponse,
  PlatformInfoResponse,
} from '@shared/types'
import { useEffect, useState } from 'react'
import { client, copyToClipboard } from '../api/client'

interface EnvPageProps {
  initialTab: 'doctor' | 'bootstrap'
  doctor: DoctorResponse | null
  platform: PlatformInfoResponse | null
  overview: OverviewResponse | null
  catalog: CatalogResponse | null
  identities: IdentityResponse | null
  onDoctorLoaded: (d: DoctorResponse) => void
  onPlatformLoaded: (p: PlatformInfoResponse) => void
  onIdentityLoaded: (i: IdentityResponse) => void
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
  onDoctorLoaded,
  onPlatformLoaded,
  onIdentityLoaded,
  onRemoveProfile,
  onToast,
  onConfirm,
}: EnvPageProps) {
  const [tab, setTab] = useState<'doctor' | 'bootstrap'>(initialTab)
  const [busyDoctor, setBusyDoctor] = useState(false)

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
    }
  }, [tab])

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
    const root = platform.runtime || '~/.dsh-super-agent-manager'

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
              code: `# 1. Windows 管理员 PowerShell 安装 WSL2（如已安装可跳过）\nwsl --install -d Ubuntu-22.04\n\n# 2. 进入 WSL，初始化独立运行根与工具链\nbash bin/init`,
            },
          ]
        : [
            {
              title: '首次安装（本机终端）',
              code: `# 初始化独立运行根与工具链（幂等，可重复执行）\nbash bin/init`,
            },
          ]),
      {
        title: '日常构建与部署',
        code: `npm run build\nbash run.sh`,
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
      </div>
      <div className="scroll-pane">{tab === 'doctor' ? renderDoctorBody() : renderBootstrapBody()}</div>
    </>
  )
}
