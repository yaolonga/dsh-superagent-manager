import { useId, useState } from 'react'
import { DingTalkCardGuide } from './DingTalkCardGuide'
import {
  type DingTalkCardTemplateScope,
  dingtalkCardTemplateStorageKey,
  loadDingTalkCardTemplates,
  rememberDingTalkCardTemplate,
} from './dingtalk-card-templates'

interface DingTalkCardSettingsProps {
  profileName: string
  state: { cardTemplateId?: string; cardTemplateSupported?: boolean; identityRef?: string }
  onChange: (patch: { cardTemplateId?: string }) => void
}

/** 仅配置一次模板；每条消息的呈现方式由 Agent 的结构化提问与插件能力自动决定。 */
export function DingTalkCardSettings({ profileName, state, onChange }: DingTalkCardSettingsProps) {
  const scope = { profileName, identityRef: state.identityRef }
  return (
    <ScopedCardSettings
      key={dingtalkCardTemplateStorageKey(scope)}
      scope={scope}
      state={state}
      onChange={onChange}
    />
  )
}

function ScopedCardSettings({
  scope,
  state,
  onChange,
}: Omit<DingTalkCardSettingsProps, 'profileName'> & { scope: DingTalkCardTemplateScope }) {
  const id = useId()
  const [templates, setTemplates] = useState(() => loadDingTalkCardTemplates(scope))
  const [manual, setManual] = useState(false)
  const [notice, setNotice] = useState('')
  const template = state.cardTemplateId?.trim() ?? ''
  const selected = manual ? 'manual' : template ? `template:${template}` : ''
  const disabled = !state.cardTemplateSupported

  const rememberTemplate = () => {
    const result = rememberDingTalkCardTemplate(scope, template)
    if (result.saved) {
      setTemplates(result.templates)
      setManual(false)
    }
    setNotice(
      result.saved
        ? '已记住此模板，仅保存在本浏览器；项目配置仍需点击页面的保存按钮。'
        : '当前浏览器无法保存模板收藏，可继续填写并保存项目配置。',
    )
  }

  return (
    <div className="field" style={{ marginTop: 16 }}>
      <label htmlFor={id}>互动卡片模板 ID（可选）</label>
      <select
        id={id}
        value={selected}
        disabled={disabled}
        aria-describedby={`${id}-source ${id}-capability`}
        onChange={(event) => {
          const value = event.target.value
          setNotice('')
          setManual(value === 'manual')
          if (value !== 'manual') {
            onChange({ cardTemplateId: value.startsWith('template:') ? value.slice(9) : '' })
          }
        }}
      >
        <option value="">使用文本消息（不配置模板）</option>
        {template && !templates.includes(template) ? (
          <option value={`template:${template}`}>当前已填：{template}</option>
        ) : null}
        {templates.map((saved) => (
          <option key={saved} value={`template:${saved}`}>
            本浏览器已记住：{saved}
          </option>
        ))}
        <option value="manual">输入新模板 ID…</option>
      </select>
      {manual ? (
        <div style={{ marginTop: 10 }}>
          <label htmlFor={`${id}-manual`}>输入或粘贴已发布的模板 ID</label>
          <input
            id={`${id}-manual`}
            value={state.cardTemplateId ?? ''}
            disabled={disabled}
            maxLength={200}
            placeholder="钉钉开放平台已发布的互动确认模板 ID"
            onChange={(event) => {
              setNotice('')
              onChange({ cardTemplateId: event.target.value })
            }}
          />
        </div>
      ) : null}
      <div id={`${id}-source`} className="hint">
        下拉来自本浏览器记住的模板，按本项目和当前钉钉账号分别保存。首次配置请先在钉钉发布模板，再粘贴模板
        ID。
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <button
          type="button"
          className="sm"
          disabled={disabled || !template || template.length > 200}
          onClick={rememberTemplate}
        >
          记住此模板
        </button>
      </div>
      <div className="hint" aria-live="polite">
        {notice}
      </div>
      <div id={`${id}-capability`} className="hint">
        {state.cardTemplateSupported
          ? '保存模板后自动选择消息样式：确认或方案选择使用按钮卡片，开放式提问和普通说明使用文本。留空时使用文本；无需为每条消息手动切换。'
          : '当前项目插件尚未提供互动卡片能力，更新 SuperAgent 插件后可配置。原有文本消息继续可用。'}
      </div>
      <DingTalkCardGuide />
    </div>
  )
}
