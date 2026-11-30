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
  const [probe, setProbe] = useState<FeishuProbeResponse | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const ghTimer = useRef<number | null>(null)
  const fsTimer = useRef<number | null>(null)

  useEffect(() => {
    if (identities?.feishu.appId && !fsAppId) setFsAppId(identities.feishu.appId)
  }, [identities?.feishu.appId])

  useEffect(() => {
    return () => {
      if (ghTimer.current) clearTimeout(ghTimer.current)
      if (fsTimer.current) clearTimeout(fsTimer.current)
    }
  }, [])

  if (!identities) return <div className="skeleton">正在检查机器人身份…</div>

  const gh = identities.github
  const feishu = identities.feishu
  const feishuProfileNames = (overview?.profiles ?? []).filter((p) => p.feishu).map((p) => p.name)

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
            onToast('飞书机器人已就绪；请重启已启用飞书的 profile 使新凭证生效')
            setFsFlow(null)
            onIdentityUpdated(await client.identity(true))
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
      setProbe(await client.feishuProbe())
    } catch (error: any) {
      onToast(error.message, true)
    } finally {
      setBusy(null)
    }
  }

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
          「浏览器授权」只会创建新应用并拿到凭证，不会授予读消息权限——飞书权限需在开放平台「权限管理」勾选、发布版本并由管理员审批。
        </div>

        {probe ? (
          <div style={{ marginTop: 10 }}>
            <div className={`check ${probe.botOk ? 'ok' : 'fail'}`}>
              <span className={`dot ${probe.botOk ? 'ok' : 'fail'}`} />
              <span className="title">应用凭证</span>
              <span className="detail">{probe.appId ? `appId ${probe.appId}` : (probe.error ?? '')}</span>
            </div>
            <div className={`check ${probe.botOk ? 'ok' : 'fail'}`}>
              <span className={`dot ${probe.botOk ? 'ok' : 'fail'}`} />
              <span className="title">列出机器人已加入的群</span>
              <span className="detail">{probe.chats ? `${probe.chats} 个群` : (probe.error ?? '')}</span>
            </div>
            <div className={`check ${probe.historyOk ? 'ok' : 'fail'}`}>
              <span className={`dot ${probe.historyOk ? 'ok' : 'fail'}`} />
              <span className="title">读取群历史（补收依赖）</span>
              <span className="detail">
                {probe.historyOk
                  ? '可以读取'
                  : `${probe.code ? `错误 ${probe.code}：` : ''}${probe.error ?? '不可用'}`}
              </span>
            </div>
            {probe.hint ? (
              <p className="hint" style={{ marginTop: 8 }}>
                {probe.hint}
              </p>
            ) : null}
            {!probe.ok && (probe.requiredScopes?.length || probe.requiredEvents?.length) ? (
              <div className="scope-box">
                <div className="row">
                  <b>飞书开放平台所需权限与事件</b>
                  <span style={{ flex: 1 }} />
                  <button
                    type="button"
                    className="sm"
                    onClick={async () => {
                      await copyToClipboard((probe.requiredScopes ?? []).map((s) => s.scope).join('\n'))
                      onToast('已复制权限清单')
                    }}
                  >
                    复制全部权限名
                  </button>
                </div>
                {probe.requiredScopes?.length ? (
                  <ul>
                    {probe.requiredScopes.map((s) => (
                      <li key={s.scope}>
                        <code>{s.scope}</code> — <span className="muted">{s.why}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {probe.requiredEvents?.length ? (
                  <div className="muted" style={{ marginTop: 6 }}>
                    事件订阅（长连接）：
                    {probe.requiredEvents.map((e) => (
                      <code key={e}>{e}</code>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {feishu.detail ? <pre style={{ marginTop: 12, maxHeight: 220 }}>{feishu.detail}</pre> : null}
      </div>
    </>
  )
}
