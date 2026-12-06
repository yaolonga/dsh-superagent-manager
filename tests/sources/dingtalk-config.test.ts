import { describe, expect, it } from 'vitest'
import { mergeDingTalkConfig, resolveDingTalkSourceEntry } from '../../src/web/sources/dingtalk-config'

describe('钉钉文字消息配置兼容', () => {
  it('首次启用无需已有来源，成功读取空来源列表也可继续', () => {
    expect(resolveDingTalkSourceEntry(null, false)).toBeUndefined()
    expect(resolveDingTalkSourceEntry({ settings: { sources: [] } }, true)).toBeUndefined()
  })

  it('已有来源读失败时拒绝覆盖，成功读取时使用最新完整条目', () => {
    expect(() => resolveDingTalkSourceEntry(null, true)).toThrow('避免覆盖已有配置')
    expect(() => resolveDingTalkSourceEntry({ settings: null }, true)).toThrow('避免覆盖已有配置')
    const entry = { id: 'dingtalk', value: { config: { readPageSize: 30 } } }
    expect(resolveDingTalkSourceEntry({ settings: { sources: [entry] } }, true)).toBe(entry)
  })

  it('保留未展示的来源配置，并应用本次表单字段', () => {
    const entry = { value: { config: { readPageSize: 30, directMessages: false } } }
    expect(mergeDingTalkConfig(entry, { directMessages: true })).toEqual({
      readPageSize: 30,
      directMessages: true,
    })
    expect(entry.value.config.directMessages).toBe(false)
    expect(mergeDingTalkConfig(undefined, { directMessages: true })).toEqual({ directMessages: true })
  })

  it('保存文字消息配置时丢弃历史模板 ID，不再校验隐藏模板', () => {
    const entry = { value: { config: { cardTemplateId: 'x'.repeat(201), readPageSize: 20 } } }
    expect(mergeDingTalkConfig(entry, { directMessages: true, cardTemplateId: 'stale' })).toEqual({
      readPageSize: 20,
      directMessages: true,
    })
    expect(entry.value.config.cardTemplateId).toHaveLength(201)
  })
})
