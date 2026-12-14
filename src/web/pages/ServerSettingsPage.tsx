import { formatServerAddress, localServerUrl } from '@shared/server-address'
import type { ManagerServerSettingsResponse } from '@shared/types'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { client, copyToClipboard } from '../api/client'

interface Props {
  onToast(message: string, error?: boolean): void
}

export function ServerSettingsPage({ onToast }: Props) {
  const [settings, setSettings] = useState<ManagerServerSettingsResponse | null>(null)
  const [host, setHost] = useState('')
  const [port, setPort] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const reset = useCallback((next: ManagerServerSettingsResponse) => {
    const value = next.saved ?? next.active
    setSettings(next)
    setHost(value.host)
    setPort(String(value.port))
    setError('')
  }, [])

  useEffect(() => {
    let current = true
    client.managerServerSettings().then(
      (value) => { if (current) reset(value) },
      (reason) => { if (current) setError(String(reason)) },
    )
    return () => { current = false }
  }, [reset])

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const value = await client.saveManagerServerSettings({ host: host.trim(), port: Number(port) })
      reset(value)
      onToast(value.pendingRestart ? '已保存，请重启 Manager 使配置生效' : '已保存，当前监听地址与配置一致')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }
  const copyCommand = async (command: string) => {
    const ok = await copyToClipboard(command).catch(() => false)
    onToast(ok ? '已复制启动命令' : '复制失败，请手动复制', !ok)
  }

  if (!settings) return error ? <div role="alert" className="card">{error}</div> : <div className="skeleton">加载中…</div>
  const { active, saved, pendingRestart, startCommand, overrides } = settings
  const changed = !saved || saved.host !== host.trim() || saved.port !== Number(port)
  return (
    <div className="server-settings">
      <form className="card" onSubmit={save}>
        <div className="card-head">
          <h2>Manager 与执行器 Hub</h2>
          <span className="spacer" />
          <span className={`tag ${pendingRestart ? 'warn' : 'ok'}`} aria-live="polite">
            {pendingRestart ? '待重启生效' : '当前运行中'}
          </span>
        </div>
        <div className="server-listeners">
          <div><span>当前监听</span><code>{formatServerAddress(active)}</code></div>
          <div><span>已保存</span><code>{saved ? formatServerAddress(saved) : '暂无配置'}</code></div>
        </div>
        {settings.warning && <p role="alert" className="server-error">{settings.warning}</p>}
        <div className="form-2col">
          <div className="field">
            <label htmlFor="server-host">监听地址</label>
            <input id="server-host" list="server-host-options" value={host} required disabled={busy}
              placeholder="127.0.0.1" onChange={(event) => setHost(event.target.value)} />
            <datalist id="server-host-options">
              <option value="127.0.0.1">仅本机</option>
              <option value="0.0.0.0">所有 IPv4 网卡</option>
              <option value="::1">仅本机 IPv6</option>
              <option value="::">所有 IPv6 网卡</option>
            </datalist>
            <div className="hint">仅本机使用 127.0.0.1，局域网可填本机网卡 IP 或 0.0.0.0。</div>
          </div>
          <div className="field">
            <label htmlFor="server-port">监听端口</label>
            <input id="server-port" value={port} type="number" min={1024} max={65535} required disabled={busy}
              placeholder="3090" onChange={(event) => setPort(event.target.value)} />
            <div className="hint">使用 1024 至 65535 之间的可用端口，默认 3090。</div>
          </div>
        </div>
        {error && <p role="alert" className="server-error">{error}</p>}
        <div className="row server-save">
          <span className="muted">保存后需重启整个 Manager。</span>
          <span className="spacer" />
          <button type="button" disabled={busy} onClick={() => reset(settings)}>还原</button>
          <button className="primary" type="submit" disabled={!changed || !host.trim() || busy}>
            {busy ? '保存中…' : '保存配置'}
          </button>
        </div>
      </form>
      <section className="card server-start">
        <div className="card-head">
          <h2>如何重启 Manager</h2>
          <span className="spacer" />
          <button type="button" onClick={() => void copyCommand(startCommand)}>复制启动命令</button>
        </div>
        <p>先复制命令，在原终端按 <kbd>Ctrl+C</kbd> 停止 Manager，再执行以下命令。重启单个 Profile 或 agent-host 无法应用服务器配置。</p>
        <pre className="server-command"><code>{startCommand}</code></pre>
        {overrides.length > 0 && <p>本次启动使用了 <code>{overrides.join('、')}</code>。请去掉对应参数或环境变量，以免覆盖保存的值。</p>}
        {saved && <p>按已保存的配置启动后，本机访问 <code>{localServerUrl(saved)}</code>。请到<a href="#/g/execution-hub">执行器 Hub</a> 查看新连接地址，并同步更新客户端。</p>}
      </section>
    </div>
  )
}
