import { useId } from 'react'

interface DingTalkCardSettingsProps {
  state: { cardTemplateId?: string; cardTemplateSupported?: boolean }
  onChange: (patch: { cardTemplateId?: string }) => void
}

/** 仅配置一次模板；每条消息的呈现方式由 Agent 的结构化提问与插件能力自动决定。 */
export function DingTalkCardSettings({ state, onChange }: DingTalkCardSettingsProps) {
  const id = useId()
  return (
    <div className="field" style={{ marginTop: 16 }}>
      <label htmlFor={id}>互动卡片模板 ID（可选）</label>
      <input
        id={id}
        value={state.cardTemplateId ?? ''}
        disabled={!state.cardTemplateSupported}
        maxLength={200}
        placeholder="钉钉开放平台已发布的互动确认模板 ID"
        onChange={(event) => onChange({ cardTemplateId: event.target.value })}
      />
      <div className="hint">
        {state.cardTemplateSupported
          ? '保存模板后自动选择消息样式：确认或方案选择使用按钮卡片，开放式提问和普通说明使用文本。留空时使用文本；无需为每条消息手动切换。'
          : '当前项目插件尚未提供互动卡片能力，更新 SuperAgent 插件后可配置。原有文本消息继续可用。'}
      </div>
    </div>
  )
}
