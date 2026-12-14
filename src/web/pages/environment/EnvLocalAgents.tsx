import type {
  LocalAgentActionResult,
  LocalAgentAuthMode,
  LocalAgentBackupSummary,
  LocalAgentConfigPreview,
  LocalAgentId,
  LocalAgentProbeOutcome,
  LocalAgentsResponse,
  ProviderConfig,
} from '@shared/types'
import { useCallback, useEffect, useState } from 'react'
import { client, copyToClipboard } from '../../api/client'
import { Dropdown } from '../../components/Dropdown'
import { AgentStrategyIcon } from './agent-icons'

interface Props {
  onToast: (message: string, error?: boolean) => void
  onMarkPendingRestart: (names: string[], reason: string) => void
  onReloadOverview: () => void
  onRefreshDoctor: () => void
  onConfirm: (opts: {
    title: string
    message: string
    confirmLabel?: string
    danger?: boolean
  }) => Promise<boolean>
}

interface AgentConfigDraft {
  authMode: LocalAgentAuthMode
  providerName: string
  model: string
  catalogModels: string[] | null
  customModel: boolean
  dirty: boolean
}

interface RemoteModelPreviewState {
  providerName: string
  loading: boolean
  models: string[]
  keySource?: string
  error?: string | null
  query: string
  open: boolean
}

interface ConfigPreviewState {
  loading: boolean
  open: boolean
  activeFile: string
  error?: string | null
  data: LocalAgentConfigPreview | null
}

function sourceLabel(source: LocalAgentProbeOutcome['source']) {
  if (source === 'system') return { text: '系统原生', cls: 'ok' }
  if (source === 'managed') return { text: 'Manager 托管', cls: 'ok' }
  return { text: '未安装', cls: 'warn' }
}

function authBadge(status: LocalAgentProbeOutcome['auth']['status']) {
  if (status === 'logged_in') return { text: '已就绪', cls: 'ok' }
  if (status === 'logged_out') return { text: '未就绪', cls: 'warn' }
  return { text: '状态未知', cls: 'warn' }
}

function summaryLine(agent: LocalAgentProbeOutcome): { ok: boolean; text: string } {
  if (!agent.available) {
    return { ok: false, text: '未检测到可用 CLI · 可点击右侧安装或展开查看候选路径' }
  }
  if (agent.modelConfig.authMode === 'provider') {
    const providerLabel =
      agent.modelConfig.providerDisplayName || agent.modelConfig.providerName || '公共 Provider'
    const count = agent.modelConfig.catalogModels?.length ?? 0
    if (agent.auth.status === 'logged_in') {
      const modelNote = agent.modelConfig.model ? `默认 ${agent.modelConfig.model}` : '未指定默认模型'
      const catalogNote = count > 0 ? ` · Catalog 共 ${count} 个模型` : ''
      return { ok: true, text: `已接入 · 复用 ${providerLabel}（${modelNote}${catalogNote}）` }
    }
    return { ok: false, text: `未就绪 · ${agent.modelConfig.compatibilityNote || agent.auth.detail}` }
  }
  if (agent.auth.status === 'logged_in') {
    return { ok: true, text: `已接入 · ${agent.auth.method || agent.auth.configHome}` }
  }
  return { ok: false, text: '未登录 · 需执行命令行登录或右侧切换公共 Provider' }
}

function draftFromAgent(
  agent: LocalAgentProbeOutcome,
  compatibleProviders: ProviderConfig[],
): AgentConfigDraft {
  const providerName = agent.modelConfig.providerName ?? compatibleProviders[0]?.name ?? ''
  const selectedProvider = compatibleProviders.find((p) => p.name === providerName)
  const model = agent.modelConfig.model ?? selectedProvider?.models[0] ?? ''
  const listed = selectedProvider?.models ?? []
  const customModel = Boolean(model && listed.length > 0 && !listed.includes(model))
  return {
    authMode: agent.modelConfig.authMode,
    providerName,
    model,
    catalogModels: agent.modelConfig.catalogModels ?? null,
    customModel,
    dirty: false,
  }
}

export function EnvLocalAgents({
  onToast,
  onMarkPendingRestart,
  onReloadOverview,
  onRefreshDoctor,
  onConfirm,
}: Props) {
  const [data, setData] = useState<LocalAgentsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [restartIdle, setRestartIdle] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [expandedAgents, setExpandedAgents] = useState<Record<string, boolean>>({})
  const [expandedCandidates, setExpandedCandidates] = useState<Record<string, boolean>>({})
  const [expandedBackups, setExpandedBackups] = useState<Record<string, boolean>>({})
  const [drafts, setDrafts] = useState<Record<string, AgentConfigDraft>>({})
  const [remotePreviews, setRemotePreviews] = useState<Record<string, RemoteModelPreviewState>>({})
  const [configPreviews, setConfigPreviews] = useState<Record<string, ConfigPreviewState>>({})

  const syncDraftsFromResponse = useCallback((next: LocalAgentsResponse, resetDirtyIds?: Set<string>) => {
    setDrafts((prev) => {
      const updated: Record<string, AgentConfigDraft> = { ...prev }
      for (const agent of next.agents) {
        const existing = prev[agent.id]
        if (existing?.dirty && !resetDirtyIds?.has(agent.id)) continue
        const compatible = next.availableProviders.filter((p) =>
          agent.capabilities.supportedProviderApis.includes(p.api),
        )
        updated[agent.id] = draftFromAgent(agent, compatible)
      }
      return updated
    })
  }, [])

  const load = useCallback(
    async (checkUpdates = false) => {
      setLoading(true)
      setLoadError(null)
      try {
        const next = await client.localAgents(checkUpdates)
        setData(next)
        syncDraftsFromResponse(next)
      } catch (error: any) {
        setLoadError(error?.message || '检测本机智能体失败')
      } finally {
        setLoading(false)
      }
    },
    [syncDraftsFromResponse],
  )

  useEffect(() => {
    void load(false)
  }, [load])

  const applyActionResult = (res: LocalAgentActionResult) => {
    setData((prev) => {
      const providers = prev?.availableProviders ?? []
      if (!prev) {
        const nextResp = {
          agents: [res.agent],
          availableProviders: providers,
          checkedAt: res.agent.checkedAt,
        }
        syncDraftsFromResponse(
          nextResp,
          res.action === 'configure' || res.action === 'restore' ? new Set([res.agent.id]) : undefined,
        )
        return nextResp
      }
      const exists = prev.agents.some((a) => a.id === res.agent.id)
      const agents = exists
        ? prev.agents.map((a) => (a.id === res.agent.id ? res.agent : a))
        : [...prev.agents, res.agent]
      const nextResp = { agents, availableProviders: providers, checkedAt: res.agent.checkedAt }
      syncDraftsFromResponse(
        nextResp,
        res.action === 'configure' || res.action === 'restore' ? new Set([res.agent.id]) : undefined,
      )
      return nextResp
    })
    onToast(res.message)
    if (res.pendingRestartProfiles.length) {
      onMarkPendingRestart(res.pendingRestartProfiles, `${res.agent.name} 环境配置已变更`)
    }
    if (res.restartedProfiles.length || res.action !== 'probe') {
      onReloadOverview()
      onRefreshDoctor()
    }
  }

  const runAction = async (
    agent: LocalAgentProbeOutcome,
    action: 'probe' | 'install' | 'upgrade' | 'uninstall',
  ) => {
    const id: LocalAgentId = agent.id
    const envKeys = agent.envBindings.map((b) => b.key).join('、')
    if (action === 'install') {
      const ok = await onConfirm({
        title: `安装托管 ${agent.name}`,
        message: `将通过 Manager 内置 Node 工具链把 ${agent.npmPackage} 安装到 ~/.dsh-superagent-manager/${agent.capabilities.managedSubdir}/ 并执行真实探针验证。`,
        confirmLabel: '开始安装',
      })
      if (!ok) return
    } else if (action === 'upgrade') {
      const ok = await onConfirm({
        title: `升级托管 ${agent.name}`,
        message: `将把 ${agent.npmPackage} 升级到 npm 最新版（先在临时目录安装并通过探针校验后再替换，失败自动回滚）。`,
        confirmLabel: '开始升级',
      })
      if (!ok) return
    } else if (action === 'uninstall') {
      const ok = await onConfirm({
        title: `卸载 Manager 托管副本（${agent.name}）`,
        message: `仅删除 ~/.dsh-superagent-manager/${agent.capabilities.managedSubdir}/ 目录下的托管副本，不会触碰任何系统原生 CLI。卸载后受管服务将停止注入 ${envKeys || '对应环境变量'}。`,
        confirmLabel: '确认卸载',
        danger: true,
      })
      if (!ok) return
    }

    setBusyAction(`${id}:${action}`)
    try {
      const res =
        action === 'probe'
          ? await client.probeLocalAgent(id, true, restartIdle)
          : action === 'install'
            ? await client.installLocalAgent(id, restartIdle)
            : action === 'upgrade'
              ? await client.upgradeLocalAgent(id, restartIdle)
              : await client.uninstallLocalAgent(id, restartIdle)
      applyActionResult(res)
    } catch (error: any) {
      onToast(error?.message || '操作失败', true)
    } finally {
      setBusyAction(null)
    }
  }

  const saveAgentConfig = async (
    agent: LocalAgentProbeOutcome,
    input: {
      authMode: LocalAgentAuthMode
      providerName: string | null
      model: string | null
      catalogModels: string[] | null
    },
  ) => {
    setBusyAction(`${agent.id}:configure`)
    try {
      const res = await client.configureLocalAgent(agent.id, {
        authMode: input.authMode,
        providerName: input.authMode === 'provider' ? input.providerName : null,
        model: input.model?.trim() || null,
        catalogModels: input.authMode === 'provider' ? input.catalogModels : null,
        restartIdle,
      })
      applyActionResult(res)
    } catch (error: any) {
      onToast(error?.message || '保存认证与模型配置失败', true)
    } finally {
      setBusyAction(null)
    }
  }

  const restoreAgentBackup = async (agent: LocalAgentProbeOutcome, backup: LocalAgentBackupSummary) => {
    const ok = await onConfirm({
      title: `还原 ${agent.name} 配置备份`,
      message:
        backup.origin === 'system-baseline'
          ? `将切回「CLI 原生登录」模式，并把备份时的原始文件（${backup.files.join('、')}）写回 ${backup.configHome}；当前配置会先自动保留一份还原前快照。`
          : `将把配置还原为「${backup.label}」（${backup.files.join('、')}）；当前配置会先自动保留一份还原前快照。`,
      confirmLabel: '确认还原',
    })
    if (!ok) return
    setBusyAction(`${agent.id}:restore`)
    try {
      const res = await client.restoreLocalAgent(agent.id, backup.id, restartIdle)
      applyActionResult(res)
    } catch (error: any) {
      onToast(error?.message || '还原备份失败', true)
    } finally {
      setBusyAction(null)
    }
  }

  const fetchRemoteModelsPreview = async (agent: LocalAgentProbeOutcome, provider: ProviderConfig) => {
    if (!provider.baseURL?.trim()) {
      onToast('该公共 Provider 缺少 baseURL，无法拉取远端模型', true)
      return
    }
    setRemotePreviews((prev) => ({
      ...prev,
      [agent.id]: {
        providerName: provider.name,
        loading: true,
        models: prev[agent.id]?.providerName === provider.name ? prev[agent.id].models : [],
        query: prev[agent.id]?.query ?? '',
        error: null,
        open: true,
      },
    }))
    try {
      const res = await client.fetchProviderModels({
        baseURL: provider.baseURL,
        apiKeyEnv: provider.apiKeyEnv ?? '',
        key: '',
        api: provider.api,
      })
      if (!res.models.length) {
        const errMsg = res.errors?.[0] || '远端未返回可用模型'
        setRemotePreviews((prev) => ({
          ...prev,
          [agent.id]: {
            providerName: provider.name,
            loading: false,
            models: [],
            keySource: res.keySource,
            error: errMsg,
            query: prev[agent.id]?.query ?? '',
            open: true,
          },
        }))
        onToast(`拉取模型失败：${errMsg}`, true)
        return
      }
      setRemotePreviews((prev) => ({
        ...prev,
        [agent.id]: {
          providerName: provider.name,
          loading: false,
          models: res.models,
          keySource: res.keySource,
          error: null,
          query: '',
          open: true,
        },
      }))
      setDrafts((prev) => {
        const cur = prev[agent.id]
        if (!cur || cur.providerName !== provider.name) return prev
        return {
          ...prev,
          [agent.id]: {
            ...cur,
            catalogModels: res.models,
            model: cur.model.trim() || res.models[0] || '',
            dirty: true,
          },
        }
      })
      onToast(`已拉取 ${res.models.length} 个远端模型，可点选默认模型并同步生成 Catalog`)
    } catch (error: any) {
      const errMsg = error?.message || '拉取远端模型失败'
      setRemotePreviews((prev) => ({
        ...prev,
        [agent.id]: {
          providerName: provider.name,
          loading: false,
          models: [],
          error: errMsg,
          query: prev[agent.id]?.query ?? '',
          open: true,
        },
      }))
      onToast(errMsg, true)
    }
  }

  const loadConfigPreview = async (agent: LocalAgentProbeOutcome, draft: AgentConfigDraft) => {
    setConfigPreviews((prev) => ({
      ...prev,
      [agent.id]: {
        loading: true,
        open: true,
        activeFile: prev[agent.id]?.activeFile || '',
        error: null,
        data: prev[agent.id]?.data ?? null,
      },
    }))
    try {
      const preview = await client.previewLocalAgent(agent.id, {
        authMode: draft.authMode,
        providerName: draft.authMode === 'provider' ? draft.providerName || null : null,
        model: draft.model.trim() || null,
        catalogModels: draft.authMode === 'provider' ? draft.catalogModels : null,
      })
      setConfigPreviews((prev) => ({
        ...prev,
        [agent.id]: {
          loading: false,
          open: true,
          activeFile: preview.files[0]?.filename ?? '',
          error: null,
          data: preview,
        },
      }))
    } catch (error: any) {
      const errMsg = error?.message || '生成配置预览失败'
      setConfigPreviews((prev) => ({
        ...prev,
        [agent.id]: {
          loading: false,
          open: true,
          activeFile: '',
          error: errMsg,
          data: null,
        },
      }))
      onToast(errMsg, true)
    }
  }

  if (loading && !data) {
    return <div className="skeleton">正在对本机 / WSL 智能体 CLI 执行真实可用性探针…</div>
  }

  if (loadError && !data) {
    return (
      <div className="card" role="alert">
        <p>{loadError}</p>
        <button type="button" onClick={() => void load(false)}>
          重试检测
        </button>
      </div>
    )
  }

  const agents = data?.agents ?? []
  const allProviders = data?.availableProviders ?? []
  const availableCount = agents.filter((a) => a.available).length
  const authReadyCount = agents.filter((a) => a.auth.status === 'logged_in').length
  const activeBindingsCount = agents.reduce(
    (sum, a) => sum + a.envBindings.filter((b) => Boolean(b.value)).length,
    0,
  )

  return (
    <>
      <div className="card" style={{ padding: '14px 18px' }}>
        <div className="row" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 8 }}>
            <h2 style={{ margin: 0 }}>本机智能体</h2>
            <span className="tag mono">
              {availableCount} / {agents.length} CLI 就绪
            </span>
            <span className="tag mono">
              {authReadyCount} / {agents.length} 已认证
            </span>
            <span className="tag mono">{activeBindingsCount} 项环境注入</span>
          </div>
          <span className="spacer" />
          <label className="row" style={{ gap: 6, fontSize: 12.5, cursor: 'pointer', userSelect: 'none' }}>
            <input
              type="checkbox"
              checked={restartIdle}
              disabled={Boolean(busyAction)}
              onChange={(e) => setRestartIdle(e.target.checked)}
              style={{ width: 'auto' }}
            />
            <span>变更后自动重启空闲实例</span>
          </label>
          <button
            type="button"
            className="sm"
            disabled={loading || Boolean(busyAction)}
            onClick={() => void load(true)}
          >
            {loading ? '检测中…' : '刷新检测'}
          </button>
        </div>
      </div>

      <div className="card agent-list-card">
        {agents.map((agent) => {
          const srcBadge = sourceLabel(agent.source)
          const auth = authBadge(agent.auth.status)
          const summary = summaryLine(agent)
          const isExpanded = Boolean(expandedAgents[agent.id])
          const isBusy = busyAction?.startsWith(`${agent.id}:`) ?? false
          const showCandidates = Boolean(expandedCandidates[agent.id]) || !agent.available
          const canInstall = agent.source !== 'system' && !agent.managedInstalled
          const canUpgrade = agent.managedInstalled
          const canUninstall = agent.managedInstalled

          const compatibleProviders = allProviders.filter((p) =>
            agent.capabilities.supportedProviderApis.includes(p.api),
          )
          const incompatibleCount = allProviders.length - compatibleProviders.length
          const draft = drafts[agent.id] ?? draftFromAgent(agent, compatibleProviders)
          const selectedProvider = compatibleProviders.find((p) => p.name === draft.providerName) ?? null
          const supportsProviderReuse = agent.capabilities.supportedAuthModes.includes('provider')
          const supportsLogin = agent.capabilities.supportedAuthModes.includes('login')

          const providerOptions = compatibleProviders.map((p) => {
            const isPreferred =
              !agent.capabilities.preferredProviderApis?.length ||
              agent.capabilities.preferredProviderApis.includes(p.api)
            const keyState = p.keyConfigured ? '已配密钥' : '缺密钥'
            const protoTag = isPreferred ? p.api : `${p.api} · 需兼容 Responses`
            return {
              value: p.name,
              label: `${p.displayName || p.name} (${protoTag} · ${keyState})`,
            }
          })

          const quickValue =
            agent.modelConfig.authMode === 'provider' && agent.modelConfig.providerName
              ? `provider:${agent.modelConfig.providerName}`
              : 'login'
          const quickOptions = [
            ...(supportsLogin ? [{ value: 'login', label: 'CLI 原生登录' }] : []),
            ...compatibleProviders.map((p) => {
              const isCurrent =
                agent.modelConfig.authMode === 'provider' && agent.modelConfig.providerName === p.name
              const shownModel = isCurrent ? agent.modelConfig.model : p.models[0]
              return {
                value: `provider:${p.name}`,
                label: `${p.displayName || p.name}${shownModel ? ` · ${shownModel}` : ''}`,
              }
            }),
          ]

          const updateDraft = (patch: Partial<AgentConfigDraft>) => {
            setDrafts((prev) => ({
              ...prev,
              [agent.id]: { ...(prev[agent.id] ?? draft), ...patch, dirty: true },
            }))
          }

          const configChanged =
            draft.authMode !== agent.modelConfig.authMode ||
            (draft.authMode === 'provider' &&
              (draft.providerName !== (agent.modelConfig.providerName ?? '') ||
                draft.model.trim() !== (agent.modelConfig.model ?? '')))

          const toggleExpand = () =>
            setExpandedAgents((prev) => ({
              ...prev,
              [agent.id]: !prev[agent.id],
            }))

          return (
            <div key={agent.id} className="agent-row-wrap">
              <div className="agent-row">
                <button
                  type="button"
                  className="agent-row-main"
                  aria-expanded={isExpanded}
                  onClick={toggleExpand}
                >
                  <AgentStrategyIcon id={agent.id} size={34} />
                  <div className="agent-row-info">
                    <div className="agent-row-title">
                      <strong>{agent.name}</strong>
                      <span className="agent-row-ver mono">
                        {agent.version ? `CLI ${agent.version}` : '未安装'}
                      </span>
                      {agent.source !== 'none' ? (
                        <span className="agent-row-ver">· {srcBadge.text}</span>
                      ) : null}
                      {agent.hasUpdate && agent.latestVersion ? (
                        <span className="tag warn mono">可更新 v{agent.latestVersion}</span>
                      ) : null}
                    </div>
                    <div className="agent-row-sub" title={agent.auth.configHome}>
                      <span className={`agent-status-dot ${summary.ok ? 'ok' : 'warn'}`} />
                      <span className="agent-row-sub-text">{summary.text}</span>
                    </div>
                  </div>
                </button>

                <div className="agent-row-actions">
                  <button
                    type="button"
                    className="agent-detail-toggle"
                    aria-expanded={isExpanded}
                    onClick={toggleExpand}
                  >
                    <span>{isExpanded ? '收起' : '详情'}</span>
                    <span aria-hidden="true">{isExpanded ? '⌄' : '›'}</span>
                  </button>

                  {!agent.available && canInstall ? (
                    <button
                      type="button"
                      className="sm primary"
                      disabled={isBusy}
                      onClick={() => void runAction(agent, 'install')}
                    >
                      {busyAction === `${agent.id}:install` ? '安装中…' : '托管安装'}
                    </button>
                  ) : supportsProviderReuse && quickOptions.length > 0 ? (
                    <div className="agent-quick-dd">
                      <Dropdown
                        value={quickValue}
                        options={quickOptions}
                        placeholder="选择认证 / Provider"
                        disabled={isBusy}
                        onChange={(nextVal) => {
                          if (nextVal === quickValue) return
                          if (nextVal === 'login') {
                            void saveAgentConfig(agent, {
                              authMode: 'login',
                              providerName: null,
                              model: null,
                              catalogModels: null,
                            })
                            return
                          }
                          if (nextVal.startsWith('provider:')) {
                            const nextProviderName = nextVal.slice('provider:'.length)
                            const target = compatibleProviders.find((p) => p.name === nextProviderName)
                            void saveAgentConfig(agent, {
                              authMode: 'provider',
                              providerName: nextProviderName,
                              model: target?.models[0] ?? null,
                              catalogModels: null,
                            })
                          }
                        }}
                      />
                    </div>
                  ) : (
                    <span className={`tag ${auth.cls}`}>{auth.text}</span>
                  )}
                </div>
              </div>

              {isExpanded ? (
                <div className="agent-detail-panel">
                  <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                    <span className="tag mono">{agent.npmPackage}</span>
                    <span className={`tag ${srcBadge.cls}`}>{srcBadge.text}</span>
                    <span className={`tag ${auth.cls}`}>
                      {agent.modelConfig.authMode === 'provider' ? 'Provider 复用' : 'CLI 登录'} · {auth.text}
                    </span>
                    {agent.version ? <span className="tag mono">v{agent.version}</span> : null}
                    {agent.latestVersion ? (
                      <span className={`tag mono${agent.hasUpdate ? ' warn' : ''}`}>
                        {agent.hasUpdate ? `最新 v${agent.latestVersion}` : `已最新 v${agent.latestVersion}`}
                      </span>
                    ) : null}
                    <span className="spacer" />
                    <button
                      type="button"
                      className="sm"
                      disabled={isBusy}
                      onClick={() => void runAction(agent, 'probe')}
                    >
                      {busyAction === `${agent.id}:probe` ? '探测中…' : '重新检测'}
                    </button>
                    <button
                      type="button"
                      className={`sm${canInstall ? ' primary' : ''}`}
                      disabled={isBusy || !canInstall}
                      title={
                        agent.source === 'system'
                          ? `系统路径 ${agent.binPath} 已可用，优先复用不重复安装`
                          : agent.managedInstalled
                            ? '已托管安装，如需更新请点「升级托管副本」'
                            : `使用内置 Node 工具链安装到 ${agent.capabilities.managedSubdir}`
                      }
                      onClick={() => void runAction(agent, 'install')}
                    >
                      {busyAction === `${agent.id}:install` ? '安装中…' : '托管安装到 Toolchain'}
                    </button>
                    {canUpgrade ? (
                      <button
                        type="button"
                        className={`sm${agent.hasUpdate ? ' primary' : ''}`}
                        disabled={isBusy}
                        onClick={() => void runAction(agent, 'upgrade')}
                      >
                        {busyAction === `${agent.id}:upgrade` ? '升级中…' : '升级托管副本'}
                      </button>
                    ) : null}
                    {canUninstall ? (
                      <button
                        type="button"
                        className="sm danger"
                        disabled={isBusy}
                        onClick={() => void runAction(agent, 'uninstall')}
                      >
                        {busyAction === `${agent.id}:uninstall` ? '卸载中…' : '卸载托管副本'}
                      </button>
                    ) : null}
                  </div>

                  <div className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
                    {agent.description}
                    {agent.source === 'system'
                      ? ' 当前正在使用宿主机系统原生安装，Manager 不会重复安装，也不会允许卸载或修改系统目录。'
                      : ''}
                  </div>

                  <dl className="kv" style={{ marginBottom: 12 }}>
                    <dt>生效路径</dt>
                    <dd className="row" style={{ gap: 8 }}>
                      <span>{agent.binPath ?? '未检测到（未注入）'}</span>
                      {agent.binPath ? (
                        <button
                          type="button"
                          className="sm"
                          onClick={async () => {
                            await copyToClipboard(agent.binPath!)
                            onToast('已复制可执行文件路径')
                          }}
                        >
                          复制路径
                        </button>
                      ) : null}
                    </dd>

                    <dt>Manager 托管</dt>
                    <dd>
                      {agent.managedInstalled
                        ? `v${agent.managedVersion ?? '?'} · ${agent.managedBinPath}`
                        : `未安装托管副本（${agent.capabilities.managedSubdir}）`}
                    </dd>

                    {agent.envBindings.map((binding) => (
                      <div key={binding.key} style={{ display: 'contents' }}>
                        <dt>{binding.key}</dt>
                        <dd>
                          <span>{binding.value ?? '未注入'}</span>
                          <span
                            className="muted"
                            style={{ marginLeft: 8, fontFamily: 'var(--dsw-font-family)' }}
                          >
                            {binding.description}
                          </span>
                        </dd>
                      </div>
                    ))}

                    <dt>认证与凭据状态</dt>
                    <dd>
                      <span className={`tag ${auth.cls}`} style={{ marginRight: 8 }}>
                        {auth.text}
                      </span>
                      <span style={{ fontFamily: 'var(--dsw-font-family)' }}>{agent.auth.detail}</span>
                    </dd>
                  </dl>

                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 8,
                      border: '1px solid var(--dsw-alias-border-l2)',
                      background: 'var(--dsw-alias-bg-layer-1)',
                      marginBottom: 12,
                    }}
                  >
                    <div className="row" style={{ gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 13 }}>认证方式与模型策略</strong>
                      {agent.capabilities.configFormatHint ? (
                        <span className="tag mono">{agent.capabilities.configFormatHint}</span>
                      ) : null}
                      <span className="spacer" />
                      {supportsLogin && supportsProviderReuse ? (
                        <div className="row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className={`sm${draft.authMode === 'login' ? ' primary' : ''}`}
                            disabled={isBusy}
                            onClick={() => updateDraft({ authMode: 'login' })}
                          >
                            CLI 原生登录
                          </button>
                          <button
                            type="button"
                            className={`sm${draft.authMode === 'provider' ? ' primary' : ''}`}
                            disabled={isBusy}
                            onClick={() => {
                              const fallbackProvider =
                                draft.providerName &&
                                compatibleProviders.some((p) => p.name === draft.providerName)
                                  ? draft.providerName
                                  : (compatibleProviders[0]?.name ?? '')
                              const target = compatibleProviders.find((p) => p.name === fallbackProvider)
                              updateDraft({
                                authMode: 'provider',
                                providerName: fallbackProvider,
                                model: draft.model || target?.models[0] || '',
                              })
                            }}
                          >
                            复用公共 Provider
                          </button>
                        </div>
                      ) : null}
                    </div>

                    {draft.authMode === 'provider' && supportsProviderReuse ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {agent.capabilities.providerProtocolNote ? (
                          <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
                            {agent.capabilities.providerProtocolNote}
                            {incompatibleCount > 0
                              ? `（已按策略自动过滤 ${incompatibleCount} 个协议不兼容的公共 Provider）`
                              : ''}
                          </div>
                        ) : null}

                        {compatibleProviders.length === 0 ? (
                          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                            <span className="muted" style={{ fontSize: 12.5 }}>
                              当前没有符合策略协议（{agent.capabilities.supportedProviderApis.join(' / ')}
                              ）的公共 Provider。
                            </span>
                            <a className="btn sm" href="#/g/models">
                              前往模型配置添加 Provider
                            </a>
                          </div>
                        ) : (
                          <div className="form-2col">
                            <div className="field">
                              <span className="field-label" style={{ fontSize: 12.5, fontWeight: 500 }}>
                                选择公共 Provider
                              </span>
                              <Dropdown
                                value={draft.providerName}
                                options={providerOptions}
                                placeholder="选择兼容的公共 Provider"
                                disabled={isBusy}
                                onChange={(nextName) => {
                                  const nextProv = compatibleProviders.find((p) => p.name === nextName)
                                  updateDraft({
                                    providerName: nextName,
                                    model: nextProv?.models[0] ?? '',
                                    catalogModels: null,
                                    customModel: false,
                                  })
                                }}
                              />
                              {selectedProvider && !selectedProvider.keyConfigured ? (
                                <div className="hint">
                                  该 Provider 尚未设置密钥变量{' '}
                                  <code className="mono">{selectedProvider.apiKeyEnv}</code>，请前往{' '}
                                  <a href="#/g/models">模型配置</a> 补充密钥。
                                </div>
                              ) : null}
                            </div>

                            {agent.capabilities.supportsDefaultModel ? (
                              <div className="field">
                                <div className="row" style={{ gap: 8, marginBottom: 4 }}>
                                  <label htmlFor={`agent-model-input-${agent.id}`} style={{ margin: 0 }}>
                                    默认模型
                                  </label>
                                  <span className="spacer" />
                                  {(() => {
                                    const effectiveModels = draft.catalogModels?.length
                                      ? draft.catalogModels
                                      : (selectedProvider?.models ?? [])
                                    return effectiveModels.length ? (
                                      <button
                                        type="button"
                                        className="sm"
                                        disabled={isBusy}
                                        onClick={() => updateDraft({ customModel: !draft.customModel })}
                                      >
                                        {draft.customModel ? '从列表选择' : '手动填写'}
                                      </button>
                                    ) : null
                                  })()}
                                </div>
                                {(() => {
                                  const effectiveModels = draft.catalogModels?.length
                                    ? draft.catalogModels
                                    : (selectedProvider?.models ?? [])
                                  return effectiveModels.length && !draft.customModel ? (
                                    <Dropdown
                                      value={draft.model}
                                      options={effectiveModels.map((m) => ({ value: m, label: m }))}
                                      placeholder="选择默认模型"
                                      disabled={isBusy}
                                      onChange={(m) => updateDraft({ model: m })}
                                    />
                                  ) : (
                                    <input
                                      id={`agent-model-input-${agent.id}`}
                                      value={draft.model}
                                      disabled={isBusy}
                                      onChange={(e) => updateDraft({ model: e.target.value })}
                                      placeholder={
                                        selectedProvider ? '输入该 Provider 支持的模型 ID' : '先选择 Provider'
                                      }
                                    />
                                  )
                                })()}
                              </div>
                            ) : null}
                          </div>
                        )}

                        {selectedProvider
                          ? (() => {
                              const remoteState = remotePreviews[agent.id]
                              const matchingRemote =
                                remoteState && remoteState.providerName === selectedProvider.name
                                  ? remoteState
                                  : null
                              const catalogList = draft.catalogModels?.length
                                ? draft.catalogModels
                                : selectedProvider.models
                              const mergedCatalog = [
                                ...new Set([draft.model.trim(), ...catalogList].filter(Boolean)),
                              ]
                              const query = (matchingRemote?.query ?? '').trim().toLowerCase()
                              const visibleModels = query
                                ? mergedCatalog.filter((m) => m.toLowerCase().includes(query))
                                : mergedCatalog
                              const cfgPreview = configPreviews[agent.id]

                              return (
                                <div
                                  style={{
                                    padding: '10px 12px',
                                    borderRadius: 6,
                                    border: '1px dashed var(--dsw-alias-border-l2)',
                                    background: 'var(--dsw-alias-bg-layer-2)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 8,
                                  }}
                                >
                                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                                    <strong style={{ fontSize: 12.5 }}>模型目录预览（Catalog）</strong>
                                    <span className="tag mono">{mergedCatalog.length} 个模型</span>
                                    {draft.catalogModels?.length ? (
                                      <span className="tag ok">已使用远端拉取列表</span>
                                    ) : (
                                      <span className="tag">来自公共 Provider 声明</span>
                                    )}
                                    <span className="spacer" />
                                    {draft.catalogModels?.length ? (
                                      <button
                                        type="button"
                                        className="sm"
                                        disabled={isBusy}
                                        onClick={() => updateDraft({ catalogModels: null })}
                                      >
                                        恢复 Provider 原列表
                                      </button>
                                    ) : null}
                                    <button
                                      type="button"
                                      className="sm"
                                      disabled={isBusy || Boolean(matchingRemote?.loading)}
                                      onClick={() => void fetchRemoteModelsPreview(agent, selectedProvider)}
                                    >
                                      {matchingRemote?.loading ? '拉取远端模型中…' : '拉取远端模型预览'}
                                    </button>
                                    <button
                                      type="button"
                                      className="sm"
                                      disabled={isBusy || Boolean(cfgPreview?.loading)}
                                      onClick={() => {
                                        if (cfgPreview?.open && cfgPreview.data) {
                                          setConfigPreviews((prev) => ({
                                            ...prev,
                                            [agent.id]: { ...prev[agent.id], open: false },
                                          }))
                                        } else {
                                          void loadConfigPreview(agent, draft)
                                        }
                                      }}
                                    >
                                      {cfgPreview?.loading
                                        ? '生成预览中…'
                                        : cfgPreview?.open
                                          ? '收起配置与 Catalog 预览'
                                          : '预览配置与 Catalog'}
                                    </button>
                                  </div>

                                  {matchingRemote?.error ? (
                                    <div className="hint" role="alert">
                                      远端模型拉取失败：{matchingRemote.error}
                                    </div>
                                  ) : null}

                                  {mergedCatalog.length > 0 ? (
                                    <>
                                      <div className="row" style={{ gap: 8 }}>
                                        <input
                                          aria-label="筛选预览模型"
                                          value={matchingRemote?.query ?? ''}
                                          onChange={(e) => {
                                            const q = e.target.value
                                            setRemotePreviews((prev) => ({
                                              ...prev,
                                              [agent.id]: {
                                                providerName: selectedProvider.name,
                                                loading: false,
                                                models: prev[agent.id]?.models ?? [],
                                                open: true,
                                                query: q,
                                              },
                                            }))
                                          }}
                                          placeholder={`筛选模型（点击模型标签可直接设为默认模型，全部 ${mergedCatalog.length} 项将写入 model_catalog.json）`}
                                          style={{ flex: 1 }}
                                        />
                                      </div>
                                      <div
                                        style={{
                                          display: 'flex',
                                          flexWrap: 'wrap',
                                          gap: 6,
                                          maxHeight: 168,
                                          overflowY: 'auto',
                                          padding: '2px 0',
                                        }}
                                      >
                                        {visibleModels.slice(0, 120).map((m) => {
                                          const isDefault = draft.model.trim() === m
                                          return (
                                            <button
                                              key={m}
                                              type="button"
                                              className={`sm mono${isDefault ? ' primary' : ''}`}
                                              disabled={isBusy}
                                              onClick={() => updateDraft({ model: m, customModel: false })}
                                            >
                                              {isDefault ? `✓ ${m}` : m}
                                            </button>
                                          )
                                        })}
                                        {visibleModels.length > 120 ? (
                                          <span
                                            className="muted"
                                            style={{ fontSize: 12, alignSelf: 'center' }}
                                          >
                                            仅展示前 120 项，请用上方筛选框缩小范围（全部{' '}
                                            {mergedCatalog.length}
                                            项均会同步）
                                          </span>
                                        ) : null}
                                      </div>
                                    </>
                                  ) : (
                                    <div className="muted" style={{ fontSize: 12 }}>
                                      当前 Provider
                                      暂未声明模型；可点击右上角「拉取远端模型预览」或手动填写默认模型后同步生成
                                      Catalog。
                                    </div>
                                  )}

                                  {cfgPreview?.open ? (
                                    <div
                                      style={{
                                        marginTop: 4,
                                        paddingTop: 8,
                                        borderTop: '1px solid var(--dsw-alias-border-l2)',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: 8,
                                      }}
                                    >
                                      {cfgPreview.error ? (
                                        <div className="hint" role="alert">
                                          {cfgPreview.error}
                                        </div>
                                      ) : cfgPreview.data ? (
                                        <>
                                          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                                            {cfgPreview.data.files.map((file) => (
                                              <button
                                                key={file.filename}
                                                type="button"
                                                className={`sm mono${
                                                  cfgPreview.activeFile === file.filename ? ' primary' : ''
                                                }`}
                                                onClick={() =>
                                                  setConfigPreviews((prev) => ({
                                                    ...prev,
                                                    [agent.id]: {
                                                      ...prev[agent.id],
                                                      activeFile: file.filename,
                                                    },
                                                  }))
                                                }
                                              >
                                                {file.filename}
                                              </button>
                                            ))}
                                            <span className="spacer" />
                                            <button
                                              type="button"
                                              className="sm"
                                              onClick={() => void loadConfigPreview(agent, draft)}
                                            >
                                              刷新预览
                                            </button>
                                          </div>
                                          {(() => {
                                            const active =
                                              cfgPreview.data.files.find(
                                                (f) => f.filename === cfgPreview.activeFile,
                                              ) ?? cfgPreview.data.files[0]
                                            if (!active) return null
                                            return (
                                              <div>
                                                <div className="row" style={{ gap: 8, marginBottom: 4 }}>
                                                  <code className="mono" style={{ fontSize: 11.5 }}>
                                                    {active.path}
                                                  </code>
                                                  {active.note ? (
                                                    <span className="muted" style={{ fontSize: 11.5 }}>
                                                      · {active.note}
                                                    </span>
                                                  ) : null}
                                                  <span className="spacer" />
                                                  <button
                                                    type="button"
                                                    className="sm"
                                                    onClick={async () => {
                                                      await copyToClipboard(active.content)
                                                      onToast(`已复制 ${active.filename} 预览内容`)
                                                    }}
                                                  >
                                                    复制内容
                                                  </button>
                                                </div>
                                                <pre
                                                  className="mono"
                                                  style={{
                                                    margin: 0,
                                                    padding: '8px 10px',
                                                    borderRadius: 6,
                                                    background: 'var(--dsw-alias-bg-layer-1)',
                                                    fontSize: 11.5,
                                                    maxHeight: 240,
                                                    overflow: 'auto',
                                                    whiteSpace: 'pre-wrap',
                                                    wordBreak: 'break-word',
                                                  }}
                                                >
                                                  {active.content}
                                                </pre>
                                              </div>
                                            )
                                          })()}
                                        </>
                                      ) : null}
                                    </div>
                                  ) : null}
                                </div>
                              )
                            })()
                          : null}

                        {agent.modelConfig.compatibilityNote ? (
                          <div className="hint" role="alert">
                            {agent.modelConfig.compatibilityNote}
                          </div>
                        ) : null}

                        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <span className="muted" style={{ fontSize: 12 }}>
                            托管配置目录：
                            <code className="mono">
                              {agent.modelConfig.managedConfigDir ?? `toolchain/agents/${agent.id}/home`}
                            </code>
                            （不修改个人主目录配置，Provider 改密/改址自动联动同步）
                          </span>
                          <span className="spacer" />
                          <button
                            type="button"
                            className="sm primary"
                            disabled={isBusy || !draft.providerName}
                            onClick={() =>
                              void saveAgentConfig(agent, {
                                authMode: draft.authMode,
                                providerName: draft.providerName || null,
                                model: draft.model.trim() || null,
                                catalogModels: draft.catalogModels,
                              })
                            }
                          >
                            {busyAction === `${agent.id}:configure` ? '同步配置中…' : '保存并同步配置'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div className="row" style={{ gap: 8 }}>
                          <span className="muted" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
                            {configChanged ? (
                              `提示：当前实例仍在使用公共 Provider「${agent.modelConfig.providerDisplayName || agent.modelConfig.providerName}」，点击右侧按钮保存后将恢复使用 ${agent.auth.configHome} 登录态。`
                            ) : (
                              <>
                                {agent.auth.envStripNote} 请在运行环境（WSL / Linux 终端）执行：{' '}
                                <code className="mono">{agent.auth.commandHint}</code>
                              </>
                            )}
                          </span>
                          <span className="spacer" />
                          <button
                            type="button"
                            className="sm"
                            onClick={async () => {
                              await copyToClipboard(agent.auth.commandHint)
                              onToast(`已复制登录命令：${agent.auth.commandHint}`)
                            }}
                          >
                            复制登录命令
                          </button>
                          {configChanged ? (
                            <button
                              type="button"
                              className="sm primary"
                              disabled={isBusy}
                              onClick={() =>
                                void saveAgentConfig(agent, {
                                  authMode: 'login',
                                  providerName: null,
                                  model: null,
                                  catalogModels: null,
                                })
                              }
                            >
                              {busyAction === `${agent.id}:configure` ? '切换中…' : '保存并切回登录模式'}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    )}
                  </div>

                  {agent.backups?.length ? (
                    <div style={{ marginBottom: 10 }}>
                      <button
                        type="button"
                        className="sm"
                        onClick={() =>
                          setExpandedBackups((prev) => ({
                            ...prev,
                            [agent.id]: !prev[agent.id],
                          }))
                        }
                      >
                        {expandedBackups[agent.id]
                          ? `收起配置备份与还原（${agent.backups.length} 份）`
                          : `查看配置备份与还原（${agent.backups.length} 份）`}
                      </button>
                      {expandedBackups[agent.id] ? (
                        <div style={{ marginTop: 8 }}>
                          <table>
                            <thead>
                              <tr>
                                <th>备份来源 / 说明</th>
                                <th>模式与模型</th>
                                <th>备份文件</th>
                                <th>操作</th>
                              </tr>
                            </thead>
                            <tbody>
                              {agent.backups.map((backup) => (
                                <tr key={backup.id}>
                                  <td>
                                    <span
                                      className={`tag ${backup.origin === 'system-baseline' ? 'ok' : ''}`}
                                    >
                                      {backup.origin === 'system-baseline' ? '原始环境基线' : '替换前快照'}
                                    </span>{' '}
                                    <span>{backup.label}</span>
                                    <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                                      {new Date(backup.createdAt).toLocaleString()} ·{' '}
                                      <code className="mono">{backup.configHome}</code>
                                    </div>
                                  </td>
                                  <td className="mono">
                                    {backup.authMode === 'provider'
                                      ? `${backup.providerName ?? 'provider'}${backup.model ? ` / ${backup.model}` : ''}`
                                      : 'CLI 登录模式'}
                                  </td>
                                  <td className="mono">{backup.files.join(', ')}</td>
                                  <td>
                                    <button
                                      type="button"
                                      className="sm"
                                      disabled={isBusy}
                                      onClick={() => void restoreAgentBackup(agent, backup)}
                                    >
                                      {busyAction === `${agent.id}:restore` ? '还原中…' : '一键还原'}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <div>
                    <button
                      type="button"
                      className="sm"
                      onClick={() =>
                        setExpandedCandidates((prev) => ({ ...prev, [agent.id]: !showCandidates }))
                      }
                    >
                      {showCandidates
                        ? `收起系统候选探测明细（${agent.systemCandidatesChecked.length} 条）`
                        : `查看系统候选探测明细（${agent.systemCandidatesChecked.length} 条）`}
                    </button>
                    {showCandidates ? (
                      <div style={{ marginTop: 8 }}>
                        {agent.systemCandidatesChecked.length === 0 ? (
                          <div className="muted" style={{ fontSize: 12.5 }}>
                            系统 PATH 与常见 Linux 安装目录中均未发现候选可执行文件。
                          </div>
                        ) : (
                          <table>
                            <thead>
                              <tr>
                                <th>候选路径</th>
                                <th>状态</th>
                                <th>探针说明</th>
                              </tr>
                            </thead>
                            <tbody>
                              {agent.systemCandidatesChecked.map((c) => (
                                <tr key={c.path}>
                                  <td className="mono">
                                    {c.path}
                                    {c.resolvedPath && c.resolvedPath !== c.path ? (
                                      <div className="muted" style={{ fontSize: 11 }}>
                                        → {c.resolvedPath}
                                      </div>
                                    ) : null}
                                  </td>
                                  <td>
                                    <span className={`tag ${c.usable ? 'ok' : 'fail'}`}>
                                      {c.usable ? '真实可用' : '已拒绝'}
                                    </span>
                                  </td>
                                  <td className="muted">
                                    {c.usable ? '已通过 --version 探针' : c.reason || '不可用'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </>
  )
}
