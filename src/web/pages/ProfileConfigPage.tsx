import type {
  CatalogResponse,
  DoctorResponse,
  FeishuChat,
  OverviewResponse,
  ProfileDetailResponse,
  ProfileSummary,
} from '@shared/types'
import { useEffect, useState } from 'react'
import { client } from '../api/client'
import { Dropdown } from '../components/Dropdown'
import { DingTalkCardSettings } from '../sources/DingTalkCardSettings'
import { mergeDingTalkConfig, readDingTalkCardSettings, resolveDingTalkSourceEntry } from '../sources/dingtalk-card-config'

interface ProfileConfigPageProps {
  profile: ProfileSummary
  overview: OverviewResponse | null
  catalog: CatalogResponse | null
  openPolicyByDefault?: boolean
  onToast: (msg: string, err?: boolean) => void
  onReload: () => Promise<void>
  onSetBusy: (name: string, label: string | null) => void
  onMarkPendingRestart: (names: string[], reason: string) => void
}

export function ProfileConfigPage({
  profile,
  overview,
  catalog,
  openPolicyByDefault = false,
  onToast,
  onReload,
  onSetBusy,
  onMarkPendingRestart,
}: ProfileConfigPageProps) {
  const [alias, setAlias] = useState(profile.alias ?? '')
  const [repo, setRepo] = useState(profile.repo ?? '')
  const [allow, setAllow] = useState(profile.allow ?? '')
  const [feishuOn, setFeishuOn] = useState(profile.feishu)
  const [chatId, setChatId] = useState('')
  const [chatName, setChatName] = useState('')
  const [listen, setListen] = useState('mentions')
  const [syncChat, setSyncChat] = useState('')
  const [allGroups, setAllGroups] = useState(false)

  const [dingtalkOn, setDingtalkOn] = useState(profile.dingtalk)
  const [dtChatId, setDtChatId] = useState('')
  const [dtChatName, setDtChatName] = useState('')
  const [dtListen, setDtListen] = useState('mentions')
  const [dtDirectMessages, setDtDirectMessages] = useState(true)
  const [dtAllGroups, setDtAllGroups] = useState(false)
  const [dtCardTemplateId, setDtCardTemplateId] = useState('')
  const [dtCardTemplateSupported, setDtCardTemplateSupported] = useState(false)
  const [dtCardTemplateEdited, setDtCardTemplateEdited] = useState(false)

  const [chats, setChats] = useState<FeishuChat[] | null>(null)
  const [chatErr, setChatErr] = useState<string | null>(null)
  const [detail, setDetail] = useState<ProfileDetailResponse | null>(null)
  const [profileDoctor, setProfileDoctor] = useState<DoctorResponse | null>(null)

  const [modelMode, setModelMode] = useState<'inherit' | 'custom'>(
    profile.model?.provider ? 'custom' : 'inherit',
  )
  const [modelProvider, setModelProvider] = useState(profile.model?.provider ?? '')
  const [modelName, setModelName] = useState(profile.model?.model ?? '')
  const [busyBtn, setBusyBtn] = useState<string | null>(null)
  const [syncPicker, setSyncPicker] = useState<{ all: boolean; selected: Set<string> } | null>(null)

  const providers = catalog?.providers?.providers ?? []
  const shared = catalog?.providers?.default ?? overview?.models
  const selectedProvider = providers.find((p) => p.name === modelProvider)

  const loadData = async () => {
    setDtCardTemplateSupported(false)
    setDtCardTemplateEdited(false)
    try {
      const [src, det] = await Promise.all([
        client.profileSource(profile.name),
        client.profileDetail(profile.name).catch(() => null),
      ])
      if (det) setDetail(det)
      const proj = src.project ?? {}
      setAlias(proj.alias ?? profile.alias ?? '')
      setRepo(proj.repo ?? '')
      setAllow(proj.allow ?? '')
      const fs = proj.feishu ?? null
      setFeishuOn(Boolean(fs) || profile.feishu)
      if (fs) {
        setChatId(fs.chatId ?? '')
        setChatName(fs.name ?? '')
        setListen(fs.listen ?? 'mentions')
        setSyncChat(fs.syncChat ?? '')
        setAllGroups(fs.otherChats === 'mentions')
      }
      const dt = proj.dingtalk ?? null
      const dtEntry = (det?.settings?.sources ?? []).find((s: any) => s.id === 'dingtalk')
      const dtCfg = dtEntry?.value?.config
      const card = readDingTalkCardSettings(dtEntry)
      setDtCardTemplateId(card.cardTemplateId)
      setDtCardTemplateSupported(card.cardTemplateSupported)
      setDingtalkOn(Boolean(dt) || profile.dingtalk)
      if (dt || dtCfg) {
        setDtChatId(dt?.chatId ?? dtCfg?.chats?.[0]?.chatId ?? '')
        setDtChatName(dt?.name ?? dtCfg?.chats?.[0]?.name ?? '')
        setDtListen(dt?.listen ?? dtCfg?.chats?.[0]?.listen ?? 'mentions')
        setDtDirectMessages(dt?.directMessages ?? dtCfg?.directMessages ?? true)
        setDtAllGroups((dt?.otherChats ?? dtCfg?.otherChats) === 'mentions')
      }
    } catch {
      /* ignore when stopped */
    }
  }

  const loadChats = async () => {
    try {
      const res = await client.feishuChats()
      setChats(res.ok ? res.chats : [])
      setChatErr(res.ok ? null : res.error || '读取群列表失败')
    } catch (error: any) {
      setChats([])
      setChatErr(error.message)
    }
  }

  useEffect(() => {
    loadData()
    loadChats()
  }, [profile.name])

  const saveAlias = async () => {
    setBusyBtn('alias')
    try {
      await client.saveProfileAlias(profile.name, alias.trim())
      onToast(alias.trim() ? `别名已更新为「${alias.trim()}」` : '已清除别名')
      await onReload()
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusyBtn(null)
    }
  }

  const saveGithub = async () => {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim())) {
      onToast('仓库要写成 owner/name', true)
      return
    }
    setBusyBtn('gh')
    onSetBusy(profile.name, '保存并重启中…')
    try {
      await client.saveProfileSource(profile.name, {
        id: 'github',
        value: {
          enabled: true,
          config: {
            repository: repo.trim(),
            cli: `${overview?.runtime ?? ''}/bin/gh-agent`,
            pollSeconds: 60,
            failuresBeforeError: 3,
            observeIssues: false,
            observePulls: false,
            observeComments: false,
            observeCi: false,
          },
        },
        meta: { repo: repo.trim(), allow: allow.trim() },
      })
      onToast('GitHub 来源已保存，服务已重启')
      await loadData()
      await onReload()
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      onSetBusy(profile.name, null)
      setBusyBtn(null)
    }
  }

  const saveFeishu = async () => {
    if (feishuOn && !chatId.trim() && !allGroups) {
      onToast('请先选择群，或勾选「接收所有群的 @」', true)
      return
    }
    if (feishuOn && chatId.trim() && !/^oc_[A-Za-z0-9]+$/.test(chatId.trim())) {
      onToast('群 chat id 要以 oc_ 开头', true)
      return
    }
    if (syncChat.trim() && !/^oc_[A-Za-z0-9]+$/.test(syncChat.trim())) {
      onToast('名单同步群要以 oc_ 开头', true)
      return
    }
    setBusyBtn('fs')
    onSetBusy(profile.name, feishuOn ? '保存并重启中…' : '关闭飞书中…')
    try {
      await client.saveProfileSource(profile.name, {
        id: 'feishu',
        feishuRow: feishuOn,
        ...(feishuOn ? { syncChat: syncChat.trim() } : {}),
        value: {
          enabled: true,
          config: {
            cli: `${overview?.runtime ?? ''}/bin/lark-bot`,
            chats:
              feishuOn && chatId.trim() ? [{ chatId: chatId.trim(), name: chatName.trim(), listen }] : [],
            directMessages: false,
            otherChats: feishuOn && allGroups ? 'mentions' : 'none',
          },
        },
        meta: {
          feishu: feishuOn
            ? {
                chatId: chatId.trim() || null,
                name: chatName.trim(),
                listen,
                syncChat: syncChat.trim() || null,
                otherChats: allGroups ? 'mentions' : 'none',
              }
            : null,
        },
      })
      onToast(feishuOn ? '飞书来源已保存，服务已重启' : '飞书来源已关闭')
      await loadData()
      await onReload()
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      onSetBusy(profile.name, null)
      setBusyBtn(null)
    }
  }

  const saveDingtalk = async () => {
    if (dingtalkOn && dtCardTemplateSupported && dtCardTemplateId.trim().length > 200) {
      onToast('互动卡片模板 ID 最多 200 个字符', true)
      return
    }
    if (dingtalkOn && !dtDirectMessages && !dtChatId.trim() && !dtAllGroups) {
      onToast('钉钉来源至少要开启私聊、指定群或所有群的 @ 中的一项', true)
      return
    }
    setBusyBtn('dt')
    onSetBusy(profile.name, dingtalkOn ? '保存并重启中…' : '关闭钉钉中…')
    try {
      const fresh = await client.profileDetail(profile.name).catch(() => null)
      const hadEntry = (detail?.settings?.sources ?? []).some((s: any) => s.id === 'dingtalk')
      const entry = resolveDingTalkSourceEntry(fresh, dingtalkOn && (profile.dingtalk || hadEntry))
      const config = mergeDingTalkConfig(dingtalkOn ? entry : undefined, {
        chats: dingtalkOn && dtChatId.trim()
          ? [{ chatId: dtChatId.trim(), name: dtChatName.trim(), listen: dtListen }]
          : [],
        directMessages: dingtalkOn && dtDirectMessages,
        otherChats: dingtalkOn && dtAllGroups ? 'mentions' : 'none',
      }, dtCardTemplateEdited ? dtCardTemplateId : undefined)
      await client.saveProfileSource(profile.name, {
        id: 'dingtalk',
        dingtalkRow: dingtalkOn,
        value: {
          enabled: true,
          config,
        },
        meta: {
          dingtalk: dingtalkOn
            ? {
                chatId: dtChatId.trim() || null,
                name: dtChatName.trim(),
                listen: dtListen,
                directMessages: dtDirectMessages,
                otherChats: dtAllGroups ? 'mentions' : 'none',
              }
            : null,
        },
      })
      onToast(dingtalkOn ? '钉钉来源已保存，服务已重启' : '钉钉来源已关闭')
      await loadData()
      await onReload()
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      onSetBusy(profile.name, null)
      setBusyBtn(null)
    }
  }

  const saveModel = async () => {
    if (modelMode === 'custom' && (!modelProvider || !modelName.trim())) {
      onToast('单独指定模型时，provider 和 model 都要填', true)
      return
    }
    setBusyBtn('model')
    try {
      await client.saveProfileModel(
        profile.name,
        modelMode === 'custom' ? modelProvider : '',
        modelMode === 'custom' ? modelName.trim() : '',
      )
      onMarkPendingRestart([profile.name], '模型配置已修改')
      onToast('模型配置已保存，重启服务后生效')
      await onReload()
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusyBtn(null)
    }
  }

  const requiredProvider = profile.model?.provider ?? shared?.provider ?? null

  const openSyncPicker = () => {
    const current = profile.providers
    const all = !Array.isArray(current)
    const selected = new Set(all ? providers.map((p) => p.name) : current)
    if (requiredProvider) selected.add(requiredProvider)
    setSyncPicker({ all, selected })
  }

  const syncProfileModels = async () => {
    if (!syncPicker) return
    const chosen = syncPicker.all
      ? null
      : providers.map((p) => p.name).filter((name) => syncPicker.selected.has(name))
    setSyncPicker(null)
    setBusyBtn('model-sync')
    onSetBusy(profile.name, '同步模型与 provider 中…')
    try {
      await client.syncModels(profile.name, chosen)
      onToast(
        chosen
          ? `${profile.name} 已同步 ${chosen.length} 个公共 provider：${chosen.join('、') || '无'}`
          : `${profile.name} 已同步全部公共 provider`,
      )
      await loadData()
      await onReload()
    } catch (error: any) {
      onToast(`同步失败：${error.message}`, true)
    } finally {
      onSetBusy(profile.name, null)
      setBusyBtn(null)
    }
  }

  const runProfileCheck = async () => {
    setBusyBtn('check')
    try {
      setProfileDoctor(await client.profileDoctor(profile.name))
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusyBtn(null)
    }
  }

  const renderChatControl = (value: string, onChange: (v: string) => void, allowEmpty: boolean) => {
    if (chats && chats.length) {
      const options = chats.map((c) => ({
        value: c.chatId,
        label: c.name || c.chatId,
        sub: c.chatId.slice(0, 14),
      }))
      if (allowEmpty) options.unshift({ value: '', label: '不同步', sub: '' })
      return (
        <Dropdown
          value={value}
          options={options}
          placeholder={allowEmpty ? '不同步' : '选择机器人已加入的群'}
          onChange={onChange}
        />
      )
    }
    return (
      <>
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={chatErr ? '读不到群列表，可手动填 oc_…' : '正在读取群列表…'}
        />
        {chatErr ? <div className="hint">{chatErr}</div> : null}
      </>
    )
  }

  const states: any[] = detail?.sources
    ? Array.isArray(detail.sources)
      ? detail.sources
      : (detail.sources.sources ?? [])
    : []
  const blocks = detail?.settings?.blocks ?? {}

  return (
    <>
      <div className="card">
        <h2>基本信息</h2>
        <div className="row">
          <input
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
            placeholder={`设置显示别名（支持中文，留空则显示 ${profile.name}）`}
            style={{ flex: 1, minWidth: 220 }}
          />
          <button type="button" disabled={busyBtn === 'alias'} onClick={saveAlias}>
            {busyBtn === 'alias' ? '处理中…' : '保存别名'}
          </button>
        </div>
      </div>

      <div className="card">
        <h2>GitHub 来源</h2>
        <p className="muted" style={{ margin: '0 0 14px' }}>
          仓库没配置好时，这个 profile 不会工作——服务会停在 setup 阶段，工单不会产生。
        </p>
        <div className="form-grid">
          <div className="field">
            <label>仓库 owner/name</label>
            <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/repo" />
          </div>
          <div className="field">
            <label>允许名单（GitHub 账号）</label>
            <input value={allow} onChange={(e) => setAllow(e.target.value)} placeholder="github-username" />
          </div>
          <div className="field">
            <label>智能体 CLI</label>
            <input value="bin/gh-agent（机器人身份，固定）" disabled />
          </div>
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <button type="button" className="primary" disabled={busyBtn === 'gh'} onClick={saveGithub}>
            {busyBtn === 'gh' ? '处理中…' : '保存并重启'}
          </button>
        </div>
      </div>

      <div className="card">
        <h2>飞书来源（可选）</h2>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 12 }}>
          <input
            type="checkbox"
            checked={feishuOn}
            onChange={(e) => setFeishuOn(e.target.checked)}
            style={{ width: 'auto' }}
          />
          启用飞书来源
          <span className="muted" style={{ fontSize: 11.5 }}>
            会在 machine 覆盖层加上 dsh-superagent-feishu 行
          </span>
        </label>
        <div className="form-grid">
          <div className="field">
            <label>群（必选）</label>
            <div className="row" style={{ gap: 6 }}>
              <div style={{ flex: 1, minWidth: 0 }}>{renderChatControl(chatId, setChatId, false)}</div>
              <button
                type="button"
                className="icon-btn"
                title="读取机器人已加入的群"
                onClick={async () => {
                  setChats(null)
                  setChatErr(null)
                  await loadChats()
                }}
              >
                ↻
              </button>
            </div>
          </div>
          <div className="field">
            <label>群名称（可选）</label>
            <input value={chatName} onChange={(e) => setChatName(e.target.value)} placeholder="项目研发群" />
          </div>
          <div className="field">
            <label>接收方式</label>
            <Dropdown
              value={listen}
              options={[
                { value: 'mentions', label: '仅 @' },
                { value: 'all', label: '全部消息' },
              ]}
              onChange={setListen}
            />
          </div>
          <div className="field">
            <label>名单从群同步（可选）</label>
            {renderChatControl(syncChat, setSyncChat, true)}
            <div className="hint">设了就用该群成员作为“能发起工作的账号”，不用再手填名单。</div>
          </div>
        </div>
        <label
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'flex-start',
            fontSize: 12.5,
            marginTop: 12,
            color: 'var(--dsw-alias-label-secondary)',
          }}
        >
          <input
            type="checkbox"
            checked={allGroups}
            onChange={(e) => setAllGroups(e.target.checked)}
            style={{ width: 'auto', marginTop: 2 }}
          />
          <span>
            接收<b>所有群</b>的 @（不选群时用这个）——同一条 @ 会同时进入所有开着的 profile。
          </span>
        </label>
        <div className="row" style={{ marginTop: 14 }}>
          <button type="button" className="primary" disabled={busyBtn === 'fs'} onClick={saveFeishu}>
            {busyBtn === 'fs' ? '处理中…' : '保存飞书配置'}
          </button>
        </div>
      </div>

      <div className="card">
        <h2>钉钉来源（可选）</h2>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 12 }}>
          <input
            type="checkbox"
            checked={dingtalkOn}
            onChange={(e) => setDingtalkOn(e.target.checked)}
            style={{ width: 'auto' }}
          />
          启用钉钉来源
          <span className="muted" style={{ fontSize: 11.5 }}>
            会在 machine 覆盖层加上 dsh-superagent-dingtalk 行（Stream 长连接模式）
          </span>
        </label>
        <div className="form-grid">
          <div className="field">
            <label>群 openConversationId（可选）</label>
            <input
              value={dtChatId}
              onChange={(e) => setDtChatId(e.target.value)}
              placeholder="cidxxxxxxxxxxxxxxxx=="
            />
          </div>
          <div className="field">
            <label>群名称（可选）</label>
            <input
              value={dtChatName}
              onChange={(e) => setDtChatName(e.target.value)}
              placeholder="项目研发群"
            />
          </div>
          <div className="field">
            <label>指定群接收方式</label>
            <Dropdown
              value={dtListen}
              options={[
                { value: 'mentions', label: '仅 @' },
                { value: 'all', label: '全部消息' },
              ]}
              onChange={setDtListen}
            />
          </div>
        </div>
        <div className="hint" style={{ marginTop: 8 }}>
          钉钉应用的 Client ID / Secret 在左侧「机器人身份」页全局配置一次即可。
        </div>
        <label
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            fontSize: 12.5,
            marginTop: 12,
            color: 'var(--dsw-alias-label-secondary)',
          }}
        >
          <input
            type="checkbox"
            checked={dtDirectMessages}
            onChange={(e) => setDtDirectMessages(e.target.checked)}
            style={{ width: 'auto' }}
          />
          <span>接收机器人私聊消息</span>
        </label>
        <label
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'flex-start',
            fontSize: 12.5,
            marginTop: 8,
            color: 'var(--dsw-alias-label-secondary)',
          }}
        >
          <input
            type="checkbox"
            checked={dtAllGroups}
            onChange={(e) => setDtAllGroups(e.target.checked)}
            style={{ width: 'auto', marginTop: 2 }}
          />
          <span>
            接收<b>所有群</b>的 @（不填群 ID 时用这个）——同一条 @ 会同时进入所有开着的 profile。
          </span>
        </label>
        <DingTalkCardSettings
          profileName={profile.name}
          state={{ cardTemplateId: dtCardTemplateId, cardTemplateSupported: dtCardTemplateSupported }}
          onChange={(patch) => {
            setDtCardTemplateId(patch.cardTemplateId ?? '')
            setDtCardTemplateEdited(true)
          }}
        />
        <div className="row" style={{ marginTop: 14 }}>
          <button type="button" className="primary" disabled={busyBtn === 'dt'} onClick={saveDingtalk}>
            {busyBtn === 'dt' ? '处理中…' : '保存钉钉配置'}
          </button>
        </div>
      </div>

      <div className="card">
        <h2>模型设置</h2>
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
              ? `将使用公共默认 ${shared?.provider ?? '—'} / ${shared?.model ?? '—'}`
              : '只覆盖这个 profile 的 machine.patch.yml'}
          </span>
        </div>
        {modelMode === 'custom' ? (
          <div className="form-grid" style={{ marginBottom: 12 }}>
            <div className="field">
              <label>provider</label>
              <Dropdown
                value={modelProvider}
                options={providers.map((p) => ({ value: p.name, label: p.displayName || p.name }))}
                placeholder="选择 provider"
                onChange={(v) => {
                  setModelProvider(v)
                  setModelName('')
                }}
              />
            </div>
            <div className="field">
              <label>model</label>
              {selectedProvider?.models.length ? (
                <Dropdown
                  value={modelName}
                  options={selectedProvider.models.map((m) => ({ value: m, label: m }))}
                  placeholder="选择模型"
                  onChange={setModelName}
                />
              ) : (
                <input
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder={modelProvider ? '手动填写模型 ID' : '先选择 provider'}
                />
              )}
            </div>
          </div>
        ) : null}
        <div className="row">
          <button type="button" className="primary" disabled={busyBtn === 'model'} onClick={saveModel}>
            {busyBtn === 'model' ? '处理中…' : '保存模型'}
          </button>
          <button
            type="button"
            disabled={busyBtn === 'model-sync'}
            onClick={openSyncPicker}
            title="选择要同步到当前 profile 的公共 provider，并重启使其生效"
          >
            {busyBtn === 'model-sync' ? '同步中…' : '同步公共 provider'}
          </button>
          <span className="muted">保存后需重启服务生效</span>
        </div>
        <div className="hint" style={{ marginTop: 8 }}>
          已同步公共 provider：
          {Array.isArray(profile.providers) ? profile.providers.join('、') || '无' : '全部'}
        </div>
      </div>

      {syncPicker ? (
        <div className="modal open">
          <div className="modal-card">
            <div className="modal-head">
              <h2>同步公共 provider</h2>
              <span style={{ flex: 1 }} />
              <span className="muted" style={{ fontSize: 11.5 }}>
                已选 <b>{syncPicker.all ? providers.length : syncPicker.selected.size}</b> 个
              </span>
            </div>
            <div className="modal-body">
              <label className={`plugin-row${syncPicker.all ? ' picked' : ''}`}>
                <input
                  type="checkbox"
                  checked={syncPicker.all}
                  onChange={(e) => setSyncPicker({ ...syncPicker, all: e.target.checked })}
                />
                <span className="pname">全部同步</span>
                <span className="pver">以后新增的公共 provider 也会自动同步</span>
              </label>
              <div className="plugin-list">
                {providers.map((p) => {
                  const required = p.name === requiredProvider
                  const picked = syncPicker.all || required || syncPicker.selected.has(p.name)
                  return (
                    <label
                      key={p.name}
                      className={`plugin-row${picked ? ' picked' : ''}${syncPicker.all || required ? ' disabled' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={picked}
                        disabled={syncPicker.all || required}
                        onChange={(e) => {
                          const next = new Set(syncPicker.selected)
                          if (e.target.checked) next.add(p.name)
                          else next.delete(p.name)
                          setSyncPicker({ ...syncPicker, selected: next })
                        }}
                      />
                      <span className="pname">{p.displayName || p.name}</span>
                      <span className="pver">{required ? '当前使用中，必须同步' : p.name}</span>
                    </label>
                  )
                })}
              </div>
            </div>
            <div className="modal-foot">
              <span className="muted" style={{ flex: 1 }}>
                同步后会重启这个 profile
              </span>
              <button type="button" onClick={() => setSyncPicker(null)}>
                取消
              </button>
              <button type="button" className="primary" onClick={syncProfileModels}>
                同步所选
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="card">
        <h2>来源状态与运行策略</h2>
        {states.length ? (
          <dl className="kv">
            {states.map((s) => (
              <div key={s.id} style={{ display: 'contents' }}>
                <dt>{s.id}</dt>
                <dd>{s.state ?? '—'}</dd>
              </div>
            ))}
            <dt>setup</dt>
            <dd>{detail?.state?.setup?.problem?.code ?? 'ok'}</dd>
          </dl>
        ) : (
          <span className="muted">读不到来源状态（服务可能没起来）</span>
        )}
        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" disabled={busyBtn === 'check'} onClick={runProfileCheck}>
            {busyBtn === 'check' ? '检查中…' : '检查这个 profile'}
          </button>
          <a className="btn" href={`#/p/${profile.name}/panel`}>
            去面板里看
          </a>
        </div>

        {profileDoctor ? (
          <div style={{ marginTop: 10 }}>
            <div className="row" style={{ margin: '10px 0' }}>
              <span className="tag ok">通过 {profileDoctor.summary.ok}</span>
              <span className="tag warn">注意 {profileDoctor.summary.warn}</span>
              <span className="tag fail">失败 {profileDoctor.summary.fail}</span>
            </div>
            {profileDoctor.checks.map((check) => (
              <div key={check.id} className={`check ${check.status}`}>
                <span className={`dot ${check.status}`} />
                <span className="title">{check.title}</span>
                <span className="detail">{check.detail}</span>
                {check.hint ? <span className="hint">{check.hint}</span> : null}
              </div>
            ))}
          </div>
        ) : null}

        <details style={{ marginTop: 14 }} open={openPolicyByDefault}>
          <summary className="muted" style={{ cursor: 'pointer', fontSize: 12.5 }}>
            展开运行状态与策略详情（只读）
          </summary>
          {detail ? (
            <div style={{ marginTop: 10 }}>
              <dl className="kv">
                <dt>负载</dt>
                <dd>
                  运行 {detail.state?.load?.running ?? 0} · 排队 {detail.state?.load?.queued ?? 0} · 上限{' '}
                  {detail.state?.load?.maxWorkers ?? '—'}
                </dd>
                <dt>评估</dt>
                <dd>
                  mode={blocks.eval?.value?.mode ?? '—'} · timeout={blocks.eval?.value?.timeoutSeconds ?? '—'}
                  s
                </dd>
                <dt>允许名单</dt>
                <dd>{JSON.stringify(blocks.policy?.value?.sources ?? {})}</dd>
              </dl>
              <pre style={{ marginTop: 10 }}>{JSON.stringify(blocks.executor?.value ?? {}, null, 2)}</pre>
            </div>
          ) : (
            <div className="muted" style={{ marginTop: 8 }}>
              暂无详情
            </div>
          )}
        </details>
      </div>
    </>
  )
}
