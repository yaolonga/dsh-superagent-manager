import type { CatalogResponse, CreateJobState, IdentityResponse, OverviewResponse } from '@shared/types'
import { useEffect, useRef, useState } from 'react'
import { client } from '../api/client'
import { Dropdown } from '../components/Dropdown'

interface NewProfilePageProps {
  overview: OverviewResponse | null
  catalog: CatalogResponse | null
  identities: IdentityResponse | null
  onToast: (msg: string, err?: boolean) => void
  onReload: () => Promise<void>
}

export function NewProfilePage({ overview, catalog, identities, onToast, onReload }: NewProfilePageProps) {
  const downloaded = catalog?.downloaded ?? []
  const providers = catalog?.providers?.providers ?? []
  const shared = catalog?.providers?.default ?? overview?.models

  const suggestPort = () => {
    const ports = (overview?.profiles ?? []).map((p) => Number(p.port)).filter(Number.isInteger)
    return ports.length ? Math.max(...ports) + 1 : 3082
  }

  const [name, setName] = useState('')
  const [alias, setAlias] = useState('')
  const [bindHost, setBindHost] = useState('127.0.0.1')
  const [port, setPort] = useState(String(suggestPort()))
  const [repo, setRepo] = useState('')
  const [repoCheck, setRepoCheck] = useState('')
  const [checkingRepo, setCheckingRepo] = useState(false)
  const [branch, setBranch] = useState('')
  const [allow, setAllow] = useState('')
  const [clone, setClone] = useState('')
  const [pluginFilter, setPluginFilter] = useState('')
  const [picked, setPicked] = useState<Set<string>>(() => new Set(downloaded.map((i) => i.spec)))
  const [modelMode, setModelMode] = useState<'inherit' | 'custom'>('inherit')
  const [provider, setProvider] = useState('')
  const [model, setModel] = useState('')
  const [job, setJob] = useState<CreateJobState | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  const checkRepo = async () => {
    if (!repo.trim()) {
      setRepoCheck('先填 owner/name')
      return
    }
    setCheckingRepo(true)
    setRepoCheck('检查中…')
    try {
      const res = await client.checkGithubRepo(repo.trim())
      setRepoCheck(`${res.ok ? '✓' : '✗'} ${res.detail}`)
    } catch (error: any) {
      setRepoCheck(`✗ ${error.message}`)
    } finally {
      setCheckingRepo(false)
    }
  }

  const submit = async () => {
    if (modelMode === 'custom' && (!provider || !model.trim())) {
      onToast('单独指定模型时，provider 和 model 都要填', true)
      return
    }
    setSubmitting(true)
    try {
      const started = await client.startCreateProfile({
        name: name.trim(),
        alias: alias.trim(),
        host: bindHost,
        port: Number(port),
        repo: repo.trim(),
        branch: branch.trim(),
        allow: allow.trim(),
        clone: clone.trim(),
        plugins: [...picked],
        provider: modelMode === 'custom' ? provider : '',
        model: modelMode === 'custom' ? model.trim() : '',
      })
      const jobName = name.trim() || 'profile'
      setJob({ id: started.id, name: jobName, status: 'running', steps: [], log: '' })

      const poll = async () => {
        try {
          const state = await client.readCreateJob(started.id)
          setJob({ ...state, name: jobName })
          if (state.status === 'done') {
            onToast(`${jobName} 创建完成`)
            await onReload()
            return
          }
          if (state.status === 'failed' || state.status === 'unknown') {
            onToast(`${jobName} 创建失败`, true)
            await onReload()
            return
          }
          timer.current = window.setTimeout(poll, 1200)
        } catch {
          timer.current = window.setTimeout(poll, 3000)
        }
      }
      timer.current = window.setTimeout(poll, 800)
    } catch (error: any) {
      onToast(error.message, true)
      setJob(null)
    } finally {
      setSubmitting(false)
    }
  }

  if (job) {
    const started = job.startedAt ? new Date(job.startedAt).getTime() : Date.now()
    const ended = job.finishedAt ? new Date(job.finishedAt).getTime() : Date.now()
    const seconds = Math.max(0, Math.round((ended - started) / 1000))
    const icons: Record<string, string> = { done: '✓', active: '●', failed: '✕', pending: '·' }
    return (
      <div className="card">
        <div className="card-head">
          <h2>正在创建 {job.name}</h2>
          <span className="spacer" />
          <span className={`tag ${job.status === 'done' ? 'ok' : job.status === 'failed' ? 'fail' : 'warn'}`}>
            {job.status === 'done' ? '完成' : job.status === 'failed' ? '失败' : `进行中 · ${seconds}s`}
          </span>
        </div>
        <p className="muted" style={{ margin: '0 0 12px' }}>
          {job.status === 'done'
            ? 'profile 已创建，下一步配置来源。'
            : job.status === 'failed'
              ? '创建失败，已回滚（没有留下半个 profile）。'
              : '这一步通常需要 1–4 分钟：装插件、拉基线、首次启动、登记主会话。可以留在这个页面等。'}
        </p>
        <ol className="steps">
          {job.steps?.length ? (
            job.steps.map((step) => (
              <li key={step.key} className={`step ${step.status}`}>
                <span className="step-icon">{icons[step.status] ?? '·'}</span>
                <span className="step-title">{step.title}</span>
              </li>
            ))
          ) : (
            <li className="step active">
              <span className="step-icon">●</span>
              <span className="step-title">即将开始…</span>
            </li>
          )}
        </ol>
        {job.error ? (
          <pre
            style={{
              marginTop: 12,
              maxHeight: 220,
              borderColor: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent)',
            }}
          >
            {job.error}
          </pre>
        ) : null}
        <details style={{ marginTop: 12 }}>
          <summary className="muted" style={{ cursor: 'pointer', fontSize: 12.5 }}>
            查看完整日志
          </summary>
          <pre style={{ marginTop: 8, maxHeight: 280 }}>{job.log || '（暂无输出）'}</pre>
        </details>
        <div className="row" style={{ marginTop: 14 }}>
          {job.status === 'done' ? (
            <>
              <a className="btn primary" href={`#/p/${job.name}/source`}>
                下一步：配置来源
              </a>
              <a className="btn" href={`#/p/${job.name}/overview`}>
                打开概览
              </a>
            </>
          ) : null}
          {job.status === 'failed' ? (
            <button type="button" onClick={() => setJob(null)}>
              返回修改
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  const ghOk = identities?.github.loggedIn === true
  const modelOk = Boolean(shared?.provider && shared?.model)
  const selectedProvider = providers.find((p) => p.name === provider)

  return (
    <>
      <div className="banner info">
        <span>前置检查：</span>
        <span className={`tag ${identities ? (ghOk ? 'ok' : 'fail') : ''}`}>
          GitHub 机器人{' '}
          {identities ? (ghOk ? `已登录 ${identities.github.login ?? ''}` : '未登录') : '检查中'}
        </span>
        {identities && !ghOk ? (
          <a className="btn sm" href="#/g/identity">
            去登录
          </a>
        ) : null}
        <span className={`tag ${modelOk ? 'ok' : 'fail'}`}>
          默认模型 {modelOk ? `${shared?.provider} / ${shared?.model}` : '未配置'}
        </span>
        {!modelOk ? (
          <a className="btn sm" href="#/g/models">
            去配置
          </a>
        ) : null}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>1 · 基本信息</h2>
        </div>
        <div className="form-2col">
          <div className="field">
            <label>profile 名（英文 ID）</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="my-project" />
          </div>
          <div className="field">
            <label>显示别名（可选，支持中文）</label>
            <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="例如：核心服务" />
          </div>
          <div className="field">
            <label>监听地址（Bind IP）</label>
            <Dropdown
              value={bindHost}
              options={(overview?.bindHosts?.length ? overview.bindHosts : ['127.0.0.1']).map((ip) => ({
                value: ip,
                label: ip === '127.0.0.1' ? '127.0.0.1（仅本机）' : ip,
              }))}
              onChange={setBindHost}
            />
          </div>
          <div className="field">
            <label>端口</label>
            <input value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" />
          </div>
          <div className="field span-2">
            <label>GitHub 仓库（owner/name）</label>
            <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
              <input
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="owner/repo"
                style={{ flex: 1, minWidth: 0 }}
              />
              <button type="button" style={{ flex: 'none' }} disabled={checkingRepo} onClick={checkRepo}>
                {checkingRepo ? '检查中…' : '检查写权限'}
              </button>
            </div>
            {repoCheck ? <div className="hint">{repoCheck}</div> : null}
          </div>
          <div className="field">
            <label>允许名单（GitHub 账号）</label>
            <input
              value={allow}
              onChange={(e) => setAllow(e.target.value)}
              placeholder="留空默认取仓库 owner"
            />
          </div>
          <div className="field">
            <label>基线分支</label>
            <input
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="留空用仓库默认分支"
            />
          </div>
          <div className="field span-2">
            <label>本地仓库目录（可选）</label>
            <input
              value={clone}
              onChange={(e) => setClone(e.target.value)}
              placeholder="留空默认存放在项目数据目录/repo"
            />
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>2 · 插件</h2>
          <span className="tag" style={{ marginLeft: 8 }}>
            已选 {picked.size} / {downloaded.length}
          </span>
          <span className="spacer" />
          <input
            value={pluginFilter}
            onChange={(e) => setPluginFilter(e.target.value)}
            placeholder="筛选"
            style={{ width: 160 }}
          />
          <button type="button" onClick={() => setPicked(new Set(downloaded.map((i) => i.spec)))}>
            全选
          </button>
          <button
            type="button"
            onClick={() => setPicked(new Set(downloaded.filter((i) => i.core).map((i) => i.spec)))}
          >
            清空
          </button>
        </div>
        {downloaded.length ? (
          <div className="plugin-list">
            {downloaded
              .filter(
                (i) =>
                  !pluginFilter.trim() || i.name.toLowerCase().includes(pluginFilter.trim().toLowerCase()),
              )
              .map((item) => {
                const checked = picked.has(item.spec) || item.core
                return (
                  <label
                    key={item.spec}
                    className={`plugin-row${checked ? ' picked' : ''}${item.core ? ' disabled' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={item.core}
                      onChange={(e) => {
                        const next = new Set(picked)
                        if (e.target.checked) next.add(item.spec)
                        else next.delete(item.spec)
                        setPicked(next)
                      }}
                    />
                    <span className="pname">{item.name}</span>
                    <span className="pver">{item.core ? '核心' : item.version}</span>
                  </label>
                )
              })}
          </div>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            还没有已下载的插件。先去「插件 → 插件市场」下载，或手动导入。
          </p>
        )}
        <div className="hint">
          只有「已下载」的插件可选；<a href="#/g/plugins">去插件页管理</a>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>3 · 模型</h2>
        </div>
        <div className="row" style={{ marginBottom: 12 }}>
          <div className="seg">
            <button
              type="button"
              className={modelMode === 'inherit' ? 'active' : ''}
              onClick={() => setModelMode('inherit')}
            >
              继承公共默认
            </button>
            <button
              type="button"
              className={modelMode === 'custom' ? 'active' : ''}
              onClick={() => setModelMode('custom')}
            >
              单独指定
            </button>
          </div>
          <span className="muted">
            {modelMode === 'inherit'
              ? `将使用 ${shared?.provider ?? '—'} / ${shared?.model ?? '—'}`
              : '只影响这个 profile，写在它自己的覆盖层里'}
          </span>
        </div>
        {modelMode === 'custom' ? (
          <div className="form-2col">
            <div className="field">
              <label>provider</label>
              <Dropdown
                value={provider}
                options={providers.map((p) => ({ value: p.name, label: p.displayName || p.name }))}
                placeholder="选择 provider"
                onChange={(v) => {
                  setProvider(v)
                  setModel('')
                }}
              />
            </div>
            <div className="field">
              <label>model</label>
              {selectedProvider?.models.length ? (
                <Dropdown
                  value={model}
                  options={selectedProvider.models.map((m) => ({ value: m, label: m }))}
                  placeholder="选择模型"
                  onChange={setModel}
                />
              ) : (
                <input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={provider ? '手动填写模型 ID' : '先选择 provider'}
                />
              )}
            </div>
          </div>
        ) : null}
        <div className="row" style={{ marginTop: 16 }}>
          <button type="button" className="primary" disabled={submitting} onClick={submit}>
            {submitting ? '提交中…' : '创建 profile'}
          </button>
          <span className="muted">约 1–3 分钟；期间不要重复提交</span>
        </div>
      </div>
    </>
  )
}
