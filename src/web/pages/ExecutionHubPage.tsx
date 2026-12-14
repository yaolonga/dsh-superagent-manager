import { formatServerAddress } from '@shared/server-address'
import type {
  ExecutionHubClient,
  ExecutionHubConnectionAddress,
  ExecutionHubNode,
  ManagerServerSettingsResponse,
} from '@shared/types'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { client, copyToClipboard } from '../api/client'
import { Icon } from '../components/Icons'

interface Props {
  onToast(message: string, error?: boolean): void
  onConfirm(options: {
    title: string
    message: string
    confirmLabel?: string
    danger?: boolean
  }): Promise<boolean>
}
type ClientType = ExecutionHubClient['type']
function newToken() {
  // 局域网 HTTP 页面也支持 getRandomValues。
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return `dsh_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}
const typeLabel = (type: ClientType) => (type === 'executor' ? '远程执行器' : 'SuperAgent')
const providerTitleKeys = ['displayName', 'name', 'label', 'providerId', 'id', 'provider', 'slug', 'type']

function providerText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    return String(value)
  if (Array.isArray(value)) return value.map(providerText).filter(Boolean).join('、')
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, entry]) => `${key}: ${providerText(entry)}`)
      .filter((entry) => !entry.endsWith(': '))
      .join(' · ')
  }
  return ''
}

function providerCard(provider: unknown, index: number) {
  if (typeof provider === 'string' || typeof provider === 'number') {
    return { title: String(provider), details: [] as Array<[string, string]> }
  }
  if (!provider || typeof provider !== 'object' || Array.isArray(provider)) {
    return { title: `执行 Agent ${index + 1}`, details: [['能力', providerText(provider) || '已上报']] }
  }
  const values = provider as Record<string, unknown>
  const titleKey = providerTitleKeys.find((key) => typeof values[key] === 'string' && values[key].trim())
  const details: Array<[string, string]> = []
  for (const [key, value] of Object.entries(values)) {
    if (key === titleKey || value == null) continue
    const text = providerText(value)
    if (text) details.push([key, text])
  }
  return { title: titleKey ? String(values[titleKey]) : `执行 Agent ${index + 1}`, details }
}

export function ExecutionHubPage({ onToast, onConfirm }: Props) {
  const [nodes, setNodes] = useState<ExecutionHubNode[]>([])
  const [clients, setClients] = useState<ExecutionHubClient[]>([])
  const [connectionAddresses, setConnectionAddresses] = useState<ExecutionHubConnectionAddress[]>([])
  const [settings, setSettings] = useState<ManagerServerSettingsResponse | null>(null)
  const [tab, setTab] = useState<ClientType>('executor')
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState({ name: '', type: 'executor' as ClientType, token: '' })
  const [viewing, setViewing] = useState<ExecutionHubClient | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [expandedProviders, setExpandedProviders] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [hub, server] = await Promise.all([client.executionHub(), client.managerServerSettings()])
      setNodes(hub.nodes)
      setClients(hub.clients)
      setConnectionAddresses(hub.connectionAddresses)
      setSettings(server)
    } catch (error) {
      onToast(String(error), true)
    }
  }, [onToast])
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 5000)
    return () => clearInterval(timer)
  }, [load])

  const clientsByType = useMemo(() => clients.filter((item) => item.type === tab), [clients, tab])
  const configOf = (item: ExecutionHubClient, address: string) =>
    item.type === 'executor'
      ? {
          stateDir: '~/.dsh-agent-host',
          servers: [],
          hub: { endpointUrl: `${address}/ws/execution-hub/node`, token: item.token },
        }
      : {
          remoteServer: {
            enabled: true,
            hub: { enabled: true, endpointUrl: `${address}/ws/execution-hub/controller`, token: item.token },
          },
        }
  const configsOf = (item: ExecutionHubClient) =>
    connectionAddresses.map((endpoint) => ({
      ...endpoint,
      config: configOf(item, endpoint.url),
    }))

  const submit = async () => {
    if (!draft.name.trim()) return onToast('请填写客户端名称', true)
    setBusy(true)
    try {
      const result = await client.createExecutionHubClient({
        ...draft,
        token: draft.token.trim() || undefined,
      })
      setCreating(false)
      setDraft({ name: '', type: tab, token: '' })
      setViewing(result.client)
      onToast('客户端已创建')
      await load()
    } catch (error) {
      onToast(String(error), true)
    } finally {
      setBusy(false)
    }
  }
  const revoke = async (item: ExecutionHubClient) => {
    if (
      !(await onConfirm({
        title: '撤销客户端',
        message: `撤销“${item.name}”的连接授权？该客户端将立即断开。`,
        danger: true,
        confirmLabel: '撤销',
      }))
    )
      return
    setBusy(true)
    try {
      await client.revokeExecutionHubClient(item.id)
      onToast('客户端已撤销')
      if (viewing?.id === item.id) setViewing(null)
      await load()
    } catch (error) {
      onToast(String(error), true)
    } finally {
      setBusy(false)
    }
  }
  const action = async (node: ExecutionHubNode, operation: 'start' | 'restart' | 'stop') => {
    setBusy(true)
    try {
      const result = await client.executionHubNodeAction(node.nodeId, operation)
      if (!result.ok) throw new Error(result.error || '操作失败')
      onToast(`已发送 ${operation} 指令`)
      await load()
    } catch (error) {
      onToast(String(error), true)
    } finally {
      setBusy(false)
    }
  }
  const copy = async (text: string) => {
    const ok = await copyToClipboard(text).catch(() => false)
    onToast(ok ? '已复制到剪贴板' : '复制失败，请手动复制', !ok)
  }

  return (
    <div className="page-stack">
      <section className="card mgr-card hub-page-card">
        <div className="card-head">
          <div>
            <h2>执行器 Hub</h2>
          </div>
          <span className="spacer" />
          <a className="btn" href="#/g/server-settings">服务器配置</a>
          <button
            className="primary"
            onClick={() => {
              setDraft({ name: '', type: tab, token: newToken() })
              setCreating(true)
            }}
          >
            新增节点
          </button>
        </div>
        {settings && (
          <div className="hub-addresses" title={`监听 ${formatServerAddress(settings.active)}`}>
            <span className="hub-address-label">连接地址</span>
            {connectionAddresses.length ? (
              connectionAddresses.map((endpoint) => (
                <span className="hub-interface-address" key={`${endpoint.interfaceName}-${endpoint.address}`}>
                  <span>{endpoint.interfaceName}</span>
                  <code>{endpoint.url}</code>
                </span>
              ))
            ) : (
              <span className="muted">未发现可用网卡 IP</span>
            )}
            {settings.pendingRestart && (
              <a className="tag warn" href="#/g/server-settings">重启 Manager 后切换地址</a>
            )}
          </div>
        )}
        <div className="seg hub-tabs" role="tablist">
          <button
            className={tab === 'executor' ? 'active' : ''}
            role="tab"
            aria-selected={tab === 'executor'}
            onClick={() => setTab('executor')}
          >
            执行器
          </button>
          <button
            className={tab === 'superagent' ? 'active' : ''}
            role="tab"
            aria-selected={tab === 'superagent'}
            onClick={() => setTab('superagent')}
          >
            SuperAgent
          </button>
        </div>
        <div className="scroll-pane hub-client-list">
          {!clientsByType.length ? (
            <p className="muted hub-empty">暂无客户端</p>
          ) : (
            <>
              {clientsByType.map((item) => {
                const displayedNodes = nodes.filter((node) => item.nodeIds?.includes(node.nodeId))
                return (
                  <article className="hub-client" key={item.id}>
                    <div className="hub-client-main">
                      <button
                        className="hub-expand"
                        onClick={() =>
                          setExpanded((current) => ({ ...current, [item.id]: !current[item.id] }))
                        }
                        aria-expanded={!!expanded[item.id]}
                      >
                        <span>{expanded[item.id] ? '▾' : '▸'}</span>
                        <strong>{item.name}</strong>
                      </button>
                      <span className={`tag ${item.revokedAt ? 'warn' : item.connected ? 'ok' : 'warn'}`}>
                        {item.revokedAt ? '已撤销' : item.connected ? '已连接' : '未连接'}
                      </span>
                      <span className="hub-client-count">{displayedNodes.length} 个节点</span>
                      <div className="actions">
                        <button onClick={() => setViewing(item)}>查看连接配置</button>
                        <button disabled={busy || !!item.revokedAt} onClick={() => void revoke(item)}>
                          撤销
                        </button>
                      </div>
                    </div>
                    {expanded[item.id] && (
                      <div className="hub-client-details">
                        {item.type === 'executor' ? (
                          displayedNodes.length ? (
                            <div className="hub-node-grid">
                              {displayedNodes.map((node) => (
                                <section className="hub-node-card" key={node.nodeId}>
                                  <header className="hub-node-card-head">
                                    <div className="hub-node-identity">
                                      <span
                                        className={`hub-node-indicator ${node.nodeConnected ? 'online' : ''}`}
                                      />
                                      <div>
                                        <strong>{node.node?.hostname ?? node.nodeId}</strong>
                                        <code>{node.nodeId}</code>
                                      </div>
                                    </div>
                                    <span className={`hub-node-status ${node.nodeConnected ? 'online' : ''}`}>
                                      {node.nodeConnected ? '在线' : '离线'}
                                    </span>
                                  </header>
                                  {node.node ? (
                                    <div className="hub-node-meta">
                                      {node.node.platform && (
                                        <span>
                                          <small>系统</small>
                                          {node.node.platform}
                                          {node.node.arch ? ` · ${node.node.arch}` : ''}
                                        </span>
                                      )}
                                      {typeof node.node.activeAttemptCount === 'number' && (
                                        <span>
                                          <small>运行中任务</small>
                                          {node.node.activeAttemptCount}
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    <p className="hub-node-empty">等待节点连接</p>
                                  )}
                                  <div className="hub-agent-section">
                                    <div className="hub-agent-section-title">
                                      能力 <span>{node.node?.providers?.length ?? 0}</span>
                                    </div>
                                    {node.node?.providers?.length ? (
                                      <div className="hub-agent-grid">
                                        {node.node.providers.map((provider, index) => {
                                          const card = providerCard(provider, index)
                                          const providerKey = `${node.nodeId}:${card.title}:${index}`
                                          const providerExpanded = !!expandedProviders[providerKey]
                                          return (
                                              <article
                                                className={`hub-agent-card${providerExpanded ? ' expanded' : ''}`}
                                                key={providerKey}
                                              >
                                                <div className="hub-agent-row">
                                                  <span className="hub-agent-icon" aria-hidden="true">
                                                    <Icon name="server" size={15} />
                                                  </span>
                                                  <strong title={card.title}>{card.title}</strong>
                                                  {card.details.length > 0 && (
                                                    <button
                                                      type="button"
                                                      className="hub-agent-detail-toggle"
                                                      aria-expanded={providerExpanded}
                                                      onClick={() => setExpandedProviders((current) => ({
                                                        ...current,
                                                        [providerKey]: !current[providerKey],
                                                      }))}
                                                    >
                                                      {providerExpanded ? '收起' : '详细'}
                                                    </button>
                                                  )}
                                                </div>
                                                {providerExpanded && card.details.length > 0 && (
                                                  <dl className="hub-agent-details">
                                                    {card.details.map(([key, value]) => (
                                                      <div key={key}>
                                                        <dt>{key}</dt>
                                                        <dd>{value}</dd>
                                                      </div>
                                                    ))}
                                                  </dl>
                                                )}
                                              </article>
                                          )
                                        })}
                                      </div>
                                    ) : (
                                      <p className="hub-node-empty">尚未上报执行 Agent 能力</p>
                                    )}
                                  </div>
                                  <footer className="hub-node-actions">
                                    <button
                                      disabled={busy || !node.nodeConnected}
                                      onClick={() => void action(node, 'start')}
                                    >
                                      启动
                                    </button>
                                    <button
                                      disabled={busy || !node.nodeConnected}
                                      onClick={() => void action(node, 'restart')}
                                    >
                                      重启
                                    </button>
                                    <button
                                      disabled={busy || !node.nodeConnected}
                                      onClick={() => void action(node, 'stop')}
                                    >
                                      停止
                                    </button>
                                  </footer>
                                </section>
                              ))}
                            </div>
                          ) : (
                              <p className="hub-node-empty">等待节点连接</p>
                          )
                        ) : (
                          <div className="hub-linked-nodes">
                            {displayedNodes.length ? (
                              displayedNodes.map((node) => (
                                <span className="hub-linked-node" key={node.nodeId}>
                                  <i className={`hub-node-indicator ${node.nodeConnected ? 'online' : ''}`} />
                                  {node.node?.hostname ?? node.nodeId}
                                  <code>{node.nodeId}</code>
                                </span>
                              ))
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                )
              })}
            </>
          )}
        </div>
      </section>

      {creating && (
        <div className="modal open">
          <div className="modal-card">
            <div className="modal-head">
              <h2>新增节点</h2>
              <span className="spacer" />
              <button
                type="button"
                className="icon-btn"
                title="关闭"
                aria-label="关闭"
                onClick={() => setCreating(false)}
              >
                ✕
              </button>
            </div>
            <div className="modal-body-scroll hub-modal-body">
              <div className="form-2col">
                <div className="field">
                  <label htmlFor="hub-client-name">客户端名称</label>
                  <input
                    id="hub-client-name"
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    placeholder="例如：WSL 远程执行器"
                  />
                </div>
                <div className="field">
                  <label htmlFor="hub-client-type">客户端类型</label>
                  <select
                    id="hub-client-type"
                    value={draft.type}
                    onChange={(event) => setDraft({ ...draft, type: event.target.value as ClientType })}
                  >
                    <option value="executor">远程执行器</option>
                    <option value="superagent">SuperAgent</option>
                  </select>
                </div>
                <div className="field span-2">
                  <label htmlFor="hub-client-token">Token</label>
                  <div className="hub-token-input">
                    <input
                      id="hub-client-token"
                      value={draft.token}
                      onChange={(event) => setDraft({ ...draft, token: event.target.value })}
                      placeholder="填写自定义 Token，或随机生成"
                    />
                    <button type="button" onClick={() => setDraft({ ...draft, token: newToken() })}>
                      随机生成
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <div className="modal-foot">
              <button onClick={() => setCreating(false)}>取消</button>
              <button className="primary" disabled={busy || !draft.name.trim()} onClick={() => void submit()}>
                创建
              </button>
            </div>
          </div>
        </div>
      )}

      {viewing && (
        <div className="modal open">
          <div className="modal-card wide">
            <div className="modal-head">
              <div>
                <h2>{viewing.name} 连接配置</h2>
                <p>
                  {typeLabel(viewing.type)} · {viewing.connected ? '已连接' : '未连接'}
                </p>
              </div>
              <span className="spacer" />
              <button
                type="button"
                className="icon-btn"
                title="关闭"
                aria-label="关闭"
                onClick={() => setViewing(null)}
              >
                ✕
              </button>
            </div>
            <div className="modal-body-scroll hub-modal-body">
              {viewing.type === 'superagent' && (
                <div className="hub-client-id-row">
                  <span>客户端 ID</span>
                  <code>{viewing.id}</code>
                  <button type="button" onClick={() => void copy(viewing.id)}>复制 ID</button>
                </div>
              )}
              {configsOf(viewing).map(({ interfaceName, address, url, config }) => (
                <section className="hub-address-config" key={`${interfaceName}-${address}`}>
                  <div className="card-head">
                    <strong>
                      {interfaceName} · {address}
                    </strong>
                    <span className="spacer" />
                    <button onClick={() => void copy(JSON.stringify(config, null, 2))}>复制此地址配置</button>
                  </div>
                  <p className="muted">{url}</p>
                  <pre className="code-block">{JSON.stringify(config, null, 2)}</pre>
                </section>
              ))}
              <div className="actions">
                <button
                  onClick={() =>
                    void copy(
                      JSON.stringify(
                        configsOf(viewing).map(({ interfaceName, address, url, config }) => ({
                          interfaceName,
                          address,
                          url,
                          ...config,
                        })),
                        null,
                        2,
                      ),
                    )
                  }
                >
                  复制全部配置
                </button>
                <button onClick={() => void copy(viewing.token)}>复制 Token</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
