import type { DeviceFlowState, FeishuProbeResponse, IdentityResponse, OverviewResponse } from '@shared/types'
import { useEffect, useRef, useState } from 'react'
import { client, copyToClipboard } from '../api/client'

interface IdentityPageProps {
  identities: IdentityResponse | null
  overview: OverviewResponse | null
  onToast: (msg: string, err?: boolean) => void
  onIdentityUpdated: (data: IdentityResponse) => void
  onMarkPendingRestart: (names: string[], reason: string) => void
}

const FEISHU_BATCH_SCOPES_JSON = JSON.stringify(
  {
    scopes: {
      tenant: [
        'im:message:readonly',
        'im:message.group_msg',
        'im:message:send_as_bot',
        'im:chat:readonly',
        'im:resource',
      ],
      user: [],
    },
  },
  null,
  2,
)

const FEISHU_SCOPE_LIST = [
  { scope: 'im:message:readonly', why: '读群历史、批量取消息、线程消息（补收依赖）' },
  { scope: 'im:message.group_msg', why: '读群里其他人的消息，不只是发给机器人的' },
  { scope: 'im:message:send_as_bot', why: '以机器人身份回复' },
  { scope: 'im:chat:readonly', why: '列群、读群信息与成员' },
  { scope: 'im:resource', why: '下载消息里的图片和文件' },
]

export function IdentityPage({
  identities,
  overview,
  onToast,
  onIdentityUpdated,
  onMarkPendingRestart,
}: IdentityPageProps) {
  const [ghToken, setGhToken] = useState('')
  const [ghFlow, setGhFlow] = useState<DeviceFlowState | null>(null)
  const [fsAppId, setFsAppId] = useState(identities?.feishu.appId ?? '')
  const [fsSecret, setFsSecret] = useState('')
  const [fsFlow, setFsFlow] = useState<DeviceFlowState | null>(null)
  const [dtClientId, setDtClientId] = useState(identities?.dingtalk?.clientId ?? '')
  const [dtClientSecret, setDtClientSecret] = useState('')
  const [probe, setProbe] = useState<FeishuProbeResponse | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const ghTimer = useRef<number | null>(null)
  const fsTimer = useRef<number | null>(null)

  useEffect(() => {
    if (identities?.feishu.appId) setFsAppId(identities.feishu.appId)
  }, [identities?.feishu.appId])

  useEffect(() => {
    if (identities?.dingtalk?.clientId) setDtClientId(identities.dingtalk.clientId)
  }, [identities?.dingtalk?.clientId])

  useEffect(() => {
    return () => {
      if (ghTimer.current) clearTimeout(ghTimer.current)
      if (fsTimer.current) clearTimeout(fsTimer.current)
    }
  }, [])

  if (!identities) return <div className="skeleton">正在检查机器人身份…</div>

  const gh = identities.github
  const feishu = identities.feishu
  const dingtalk = identities.dingtalk
  const feishuProfileNames = (overview?.profiles ?? []).filter((p) => p.feishu).map((p) => p.name)
  const dingtalkProfileNames = (overview?.profiles ?? []).filter((p) => p.dingtalk).map((p) => p.name)

  const refreshIdentity = async () => {
    setBusy('refresh')
    try {
      onIdentityUpdated(await client.identity(true))
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusy(null)
    }
  }

  const startGhDevice = async () => {
    setBusy('gh-device')
    try {
      const flow = await client.startGithubDevice()
      setGhFlow(flow)
      if (flow.status === 'error' || !flow.code) {
        onToast('没能启动授权流程，看下方输出', true)
        return
      }
      const poll = async () => {
        if (!flow.id) return
        try {
          const res = await client.githubDeviceStatus(flow.id)
          setGhFlow((prev) =>
            prev ? { ...prev, status: res.status, output: res.output ?? prev.output } : null,
          )
          if (res.status === 'done') {
            onToast('GitHub 机器人已登录')
            setGhFlow(null)
            onIdentityUpdated(await client.identity(true))
            return
          }
          if (res.status === 'error' || res.status === 'unknown') {
            onToast('授权未完成', true)
            return
          }
          ghTimer.current = window.setTimeout(poll, 3000)
        } catch {
          ghTimer.current = window.setTimeout(poll, 5000)
        }
      }
      ghTimer.current = window.setTimeout(poll, 3000)
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusy(null)
    }
  }

  const savePat = async () => {
    if (!ghToken.trim()) {
      onToast('先粘贴 token', true)
      return
    }
    setBusy('gh-pat')
    try {
      const res = await client.saveGithubToken(ghToken.trim())
      onToast(res.ok ? 'GitHub 机器人已登录' : '登录未通过，看下方输出', !res.ok)
      setGhToken('')
      onIdentityUpdated(await client.identity(true))
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusy(null)
    }
  }

  const saveFeishu = async () => {
    setBusy('fs-save')
    try {
      const res = await client.saveFeishuApp(fsAppId.trim(), fsSecret.trim())
      if (res.ok) onMarkPendingRestart(feishuProfileNames, '飞书凭证已更新')
      onToast(
        res.ok
          ? '飞书机器人已就绪；请重启已启用飞书的 profile 使新凭证生效'
          : '已写入配置，但机器人未就绪（看下方输出）',
        !res.ok,
      )
      setFsSecret('')
      onIdentityUpdated(await client.identity(true))
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusy(null)
    }
  }

  const saveDingtalk = async () => {
    setBusy('dt-save')
    try {
      await client.saveDingtalkApp(dtClientId.trim(), dtClientSecret.trim())
      onMarkPendingRestart(dingtalkProfileNames, '钉钉应用凭证已更新')
      onToast('钉钉机器人凭证已保存；若已启用钉钉的 profile 需要新凭证，请重新保存或重启')
      setDtClientSecret('')
      onIdentityUpdated(await client.identity(true))
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusy(null)
    }
  }

  const startFsDevice = async () => {
    setBusy('fs-device')
    try {
      const flow = await client.startFeishuDevice()
      setFsFlow(flow)
      const poll = async () => {
        if (!flow.id) return
        try {
          const res = await client.feishuDeviceStatus(flow.id)
          setFsFlow((prev) =>
            prev
              ? { ...prev, status: res.status, url: res.url ?? prev.url, output: res.output ?? prev.output }
              : null,
          )
          if (res.status === 'done') {
            onMarkPendingRestart(feishuProfileNames, '飞书凭证已更新')
            onToast('飞书机器人已就绪；请按下方指引在飞书后台开通权限并拉群')
            setFsFlow(null)
            const fresh = await client.identity(true)
            onIdentityUpdated(fresh)
            if (fresh.feishu.appId) setFsAppId(fresh.feishu.appId)
            return
          }
          if (res.status === 'error') {
            onToast('授权未完成', true)
            return
          }
          fsTimer.current = window.setTimeout(poll, 4000)
        } catch {
          fsTimer.current = window.setTimeout(poll, 6000)
        }
      }
      fsTimer.current = window.setTimeout(poll, 4000)
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusy(null)
    }
  }

  const runProbe = async () => {
    setBusy('fs-probe')
    try {
      const res = await client.feishuProbe()
      setProbe(res)
      if (res.appId) setFsAppId(res.appId)
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusy(null)
    }
  }

  const activeFeishuAppId = /^cli_[A-Za-z0-9]+$/.test((probe?.appId || feishu.appId || fsAppId || '').trim())
    ? (probe?.appId || feishu.appId || fsAppId || '').trim()
    : ''
  const feishuAppUrl = (sub: string) =>
    activeFeishuAppId ? `https://open.feishu.cn/app/${activeFeishuAppId}/${sub}` : 'https://open.feishu.cn/app'

  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2>GitHub 机器人</h2>
          <span className="spacer" />
          {gh.loggedIn ? (
            <span className="tag ok">已登录 {gh.login ?? ''}</span>
          ) : (
            <span className="tag warn">未登录</span>
          )}
          <button type="button" className="sm" disabled={busy === 'refresh'} onClick={refreshIdentity}>
            {busy === 'refresh' ? '检查中…' : '重新检查'}
          </button>
        </div>
        <p className="muted" style={{ margin: '0 0 12px' }}>
          superagent 用这个身份读仓库、提 PR。新机器上必须登录一次，否则创建 profile 会在写权限检查处失败。
        </p>

        {ghFlow ? (
          <div className="card" style={{ margin: '0 0 12px' }}>
            <div className="row" style={{ marginBottom: 8 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                一次性码
              </span>
              <b className="mono" style={{ fontSize: 20, letterSpacing: 2, userSelect: 'all' }}>
                {ghFlow.code}
              </b>
              <span style={{ flex: 1 }} />
              <span className="muted" style={{ fontSize: 12 }}>
                {ghFlow.status === 'done'
                  ? '授权完成'
                  : ghFlow.status === 'error'
                    ? '失败'
                    : '等待你在浏览器里授权…'}
              </span>
            </div>
            <div className="row">
              {ghFlow.url ? (
                <a className="btn primary" href={ghFlow.url} target="_blank" rel="noopener noreferrer">
                  打开 GitHub 授权页
                </a>
              ) : null}
              <button
                type="button"
                onClick={async () => {
                  if (ghTimer.current) clearTimeout(ghTimer.current)
                  if (ghFlow.id) await client.cancelGithubDevice(ghFlow.id).catch(() => {})
                  setGhFlow(null)
                }}
              >
                取消
              </button>
            </div>
            {ghFlow.output ? <pre style={{ marginTop: 10, maxHeight: 140 }}>{ghFlow.output}</pre> : null}
          </div>
        ) : null}

        <div className="row">
          <button type="button" className="primary" disabled={busy === 'gh-device'} onClick={startGhDevice}>
            {busy === 'gh-device' ? '处理中…' : '浏览器授权登录'}
          </button>
          <span className="muted">点一下，把验证码填到 github.com/login/device 即可</span>
        </div>

        <div className="row" style={{ marginTop: 12 }}>
          <input
            type="password"
            value={ghToken}
            onChange={(e) => setGhToken(e.target.value)}
            placeholder="或用 Personal Access Token（repo 权限）"
            style={{ flex: 1, minWidth: 240 }}
          />
          <button type="button" disabled={busy === 'gh-pat'} onClick={savePat}>
            {busy === 'gh-pat' ? '处理中…' : '用 token 登录'}
          </button>
        </div>

        {gh.detail ? <pre style={{ marginTop: 12, maxHeight: 180 }}>{gh.detail}</pre> : null}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>飞书机器人</h2>
          <span className="spacer" />
          {feishu.botReady ? (
            <span className="tag ok">bot ready</span>
          ) : feishu.configured ? (
            <span className="tag warn">已配置 · 未就绪</span>
          ) : (
            <span className="tag warn">未配置</span>
          )}
        </div>
        <p className="muted" style={{ margin: '0 0 12px' }}>
          <b>已有应用</b> → 填 App ID + App Secret；<b>还没有应用</b> → 点下面的浏览器授权创建并保存凭证。
        </p>

        {fsFlow ? (
          <div className="card" style={{ margin: '0 0 12px' }}>
            <div className="row" style={{ marginBottom: 8 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                {fsFlow.status === 'done'
                  ? '授权完成'
                  : fsFlow.status === 'error'
                    ? '失败'
                    : '等待你在飞书页面完成授权…'}
              </span>
              {fsFlow.code ? (
                <span className="muted" style={{ fontSize: 12 }}>
                  用户码 {fsFlow.code}
                </span>
              ) : null}
            </div>
            <div className="row" style={{ marginBottom: 8 }}>
              {fsFlow.url ? (
                <a className="btn primary" href={fsFlow.url} target="_blank" rel="noopener noreferrer">
                  打开飞书授权页
                </a>
              ) : (
                <span className="muted">正在生成链接…</span>
              )}
              <button
                type="button"
                onClick={async () => {
                  if (fsTimer.current) clearTimeout(fsTimer.current)
                  if (fsFlow.id) await client.cancelFeishuDevice(fsFlow.id).catch(() => {})
                  setFsFlow(null)
                }}
              >
                取消
              </button>
            </div>
            {fsFlow.qr ? (
              <pre className="qr" style={{ fontSize: 8, lineHeight: 1, overflow: 'hidden' }}>
                {fsFlow.qr}
              </pre>
            ) : null}
            {fsFlow.output ? <pre style={{ marginTop: 8, maxHeight: 120 }}>{fsFlow.output}</pre> : null}
          </div>
        ) : null}

        <div className="form-grid">
          <div className="field">
            <label>App ID</label>
            <input value={fsAppId} onChange={(e) => setFsAppId(e.target.value)} placeholder="cli_…" />
          </div>
          <div className="field">
            <label>App Secret</label>
            <input
              type="password"
              value={fsSecret}
              onChange={(e) => setFsSecret(e.target.value)}
              placeholder="留空则不修改"
            />
          </div>
        </div>

        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="primary" disabled={busy === 'fs-save'} onClick={saveFeishu}>
            {busy === 'fs-save' ? '处理中…' : '保存并验证'}
          </button>
          <button type="button" disabled={busy === 'fs-device'} onClick={startFsDevice}>
            {busy === 'fs-device' ? '处理中…' : '浏览器授权（新建应用）'}
          </button>
          <button type="button" disabled={busy === 'fs-probe'} onClick={runProbe}>
            {busy === 'fs-probe' ? '检查中…' : '检查能力'}
          </button>
          {feishu.strictMode ? <span className="muted">strict-mode: {feishu.strictMode}</span> : null}
        </div>

        <div className="hint" style={{ marginTop: 8 }}>
          「浏览器授权」仅创建新应用并写入凭证（<code>lark-cli</code> 不支持静默开通敏感权限），请按下方<b>四步配置指引</b>在飞书开放平台完成权限、长连接、发布与拉群。
        </div>

        {probe ? (
          <div style={{ marginTop: 10 }}>
            <div className={`check ${probe.botOk ? 'ok' : 'fail'}`}>
              <span className={`dot ${probe.botOk ? 'ok' : 'fail'}`} />
              <span className="title">应用凭证</span>
              <span className="detail">{probe.appId ? `appId ${probe.appId}` : (probe.error ?? '')}</span>
            </div>
            <div className={`check ${!probe.botOk ? 'fail' : probe.chats ? 'ok' : 'warn'}`}>
              <span className={`dot ${!probe.botOk ? 'fail' : probe.chats ? 'ok' : 'warn'}`} />
              <span className="title">列出机器人已加入的群</span>
              <span className="detail">
                {!probe.botOk
                  ? (probe.error ?? '')
                  : probe.chats
                    ? `${probe.chats} 个群`
                    : '0 个群（请先把机器人拉入目标飞书群）'}
              </span>
            </div>
            <div
              className={`check ${
                probe.historyOk === true ? 'ok' : probe.historyOk === null ? 'warn' : 'fail'
              }`}
            >
              <span
                className={`dot ${
                  probe.historyOk === true ? 'ok' : probe.historyOk === null ? 'warn' : 'fail'
                }`}
              />
              <span className="title">读取群历史（补收依赖）</span>
              <span className="detail">
                {probe.historyOk === true
                  ? '可以读取'
                  : probe.historyOk === null
                    ? '待检测：先把机器人拉入飞书群后再点「检查能力」'
                    : `${probe.code ? `错误 ${probe.code}：` : ''}${probe.error ?? '不可用'}`}
              </span>
            </div>
            {probe.hint ? (
              <p className="hint" style={{ marginTop: 8 }}>
                {probe.hint}
              </p>
            ) : null}
          </div>
        ) : null}

        <details open={!probe || probe.historyOk !== true} className="scope-box" style={{ marginTop: 12 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, userSelect: 'none' }}>
            飞书新建应用必做 4 步配置指引
            {activeFeishuAppId ? (
              <span className="muted" style={{ fontWeight: 400, marginLeft: 8, fontSize: 12 }}>
                当前应用：<code>{activeFeishuAppId}</code>
              </span>
            ) : null}
          </summary>

          <ol style={{ margin: '10px 0 0', paddingLeft: 20, lineHeight: 1.85 }}>
            <li style={{ marginBottom: 10 }}>
              <b>第 1 步：批量开通应用权限</b>
              <div className="row" style={{ margin: '6px 0', gap: 8 }}>
                <button
                  type="button"
                  className="sm primary"
                  onClick={async () => {
                    await copyToClipboard(FEISHU_BATCH_SCOPES_JSON)
                    onToast('已复制批量导入 JSON，去飞书后台点「批量导入/导出权限」粘贴即可')
                  }}
                >
                  复制批量导入权限 JSON
                </button>
                <a
                  className="btn sm"
                  href={feishuAppUrl('auth')}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  打开飞书权限管理页 ↗
                </a>
                <button
                  type="button"
                  className="sm"
                  onClick={async () => {
                    await copyToClipboard(FEISHU_SCOPE_LIST.map((s) => s.scope).join('\n'))
                    onToast('已复制权限名清单')
                  }}
                >
                  仅复制权限名
                </button>
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                进入「开发配置 → 权限管理」，点击右上角<b>「批量导入/导出权限」</b>，直接粘贴上方复制的 JSON 并确认导入以下 5 个应用身份权限：
              </div>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                {FEISHU_SCOPE_LIST.map((s) => (
                  <li key={s.scope}>
                    <code>{s.scope}</code> — <span className="muted">{s.why}</span>
                  </li>
                ))}
              </ul>
            </li>

            <li style={{ marginBottom: 10 }}>
              <b>第 2 步：启用机器人能力并配置长连接事件</b>
              <div className="row" style={{ margin: '6px 0', gap: 8 }}>
                <a
                  className="btn sm"
                  href={feishuAppUrl('bot')}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  打开机器人能力页 ↗
                </a>
                <a
                  className="btn sm"
                  href={feishuAppUrl('event')}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  打开事件与回调页 ↗
                </a>
                <button
                  type="button"
                  className="sm"
                  onClick={async () => {
                    await copyToClipboard('im.message.receive_v1')
                    onToast('已复制事件名 im.message.receive_v1')
                  }}
                >
                  复制事件名 im.message.receive_v1
                </button>
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                ① 在「应用能力 → 机器人」确认已添加机器人能力；
                <br />② 在「开发配置 → 事件与回调」将事件配置方式设为<b>「使用长连接接收事件」</b>，并在下方「已添加事件」中添加{' '}
                <code>im.message.receive_v1</code>（接收消息 v2.0）。
                <br />
                <span>
                  提示：若保存长连接时提示「未检测到应用连接」，先启动一次已开启飞书的 profile（让本机发起连接），再回飞书页面点击保存即可。
                </span>
              </div>
            </li>

            <li style={{ marginBottom: 10 }}>
              <b>第 3 步：创建版本并申请发布（权限生效必做）</b>
              <div className="row" style={{ margin: '6px 0', gap: 8 }}>
                <a
                  className="btn sm"
                  href={feishuAppUrl('version')}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  打开版本管理与发布页 ↗
                </a>
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                权限勾选后<b>不会立即生效</b>，必须点击飞书后台顶部的<b>「创建版本」</b>，填写版本号保存后点击<b>「申请线上发布」</b>，由企业管理员审批通过。
              </div>
            </li>

            <li>
              <b>第 4 步：把机器人拉进目标群并检查能力</b>
              <div className="muted" style={{ fontSize: 12.5 }}>
                在飞书客户端打开目标群聊 →「群设置 → 群机器人 → 添加机器人」搜索并添加该应用，最后回到上方点击<b>「检查能力」</b>确认三项全部变绿。
              </div>
            </li>
          </ol>
        </details>

        {feishu.detail ? <pre style={{ marginTop: 12, maxHeight: 220 }}>{feishu.detail}</pre> : null}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>钉钉机器人</h2>
          <span className="spacer" />
          {dingtalk?.configured ? (
            <span className="tag ok">已配置 {dingtalk.clientId ?? ''}</span>
          ) : (
            <span className="tag warn">未配置</span>
          )}
        </div>
        <p className="muted" style={{ margin: '0 0 12px' }}>
          这里配置共享的钉钉企业内部应用凭证（Stream 长连接模式）。每个 profile 的钉钉来源只需在各自配置页按群或私聊隔离即可。
        </p>

        <div className="form-grid">
          <div className="field">
            <label>Client ID（AppKey）</label>
            <input
              value={dtClientId}
              onChange={(e) => setDtClientId(e.target.value)}
              placeholder="dingxxxxxxxxxxxxxxxx"
            />
          </div>
          <div className="field">
            <label>Client Secret（AppSecret）</label>
            <input
              type="password"
              value={dtClientSecret}
              onChange={(e) => setDtClientSecret(e.target.value)}
              placeholder={dingtalk?.configured ? '已配置，留空则不修改' : '填写钉钉应用 AppSecret'}
            />
          </div>
        </div>

        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="primary" disabled={busy === 'dt-save'} onClick={saveDingtalk}>
            {busy === 'dt-save' ? '保存中…' : '保存钉钉凭证'}
          </button>
        </div>
      </div>
    </>
  )
}
