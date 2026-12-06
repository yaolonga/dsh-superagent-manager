import { describe, expect, it } from 'vitest'
import { mergeDingTalkConfig, readDingTalkCardSettings, resolveDingTalkSourceEntry } from '../../src/web/sources/dingtalk-card-config'

const supported = (config: Record<string, unknown>) => ({
  fields: [{ key: 'cardTemplateId' }], value: { config },
})

describe('钉钉卡片配置兼容契约', () => {
  it('首次启用无需已有来源，读取到空来源列表也沿用旧流程', () => {
    expect(resolveDingTalkSourceEntry(null, false)).toBeUndefined()
    expect(resolveDingTalkSourceEntry({ settings: { sources: [] } }, true)).toBeUndefined()
  })

  it('已有来源读失败时拒绝覆盖，成功读取时使用最新完整条目', () => {
    expect(() => resolveDingTalkSourceEntry(null, true)).toThrow('避免覆盖已有配置')
    expect(() => resolveDingTalkSourceEntry({ settings: null }, true)).toThrow('避免覆盖已有配置')
    const entry = { id: 'dingtalk', ...supported({ cardTemplateId: 'latest' }) }
    expect(resolveDingTalkSourceEntry({ settings: { sources: [entry] } }, true)).toBe(entry)
  })

  it('从运行时字段识别能力并读取去空白模板', () => {
    expect(readDingTalkCardSettings(supported({ cardTemplateId: ' template ' })))
      .toEqual({ cardTemplateSupported: true, cardTemplateId: 'template' })
    expect(readDingTalkCardSettings()).toEqual({ cardTemplateSupported: false, cardTemplateId: '' })
  })

  it('保留运行时未展示的配置，并更新表单管理的字段', () => {
    const entry = supported({ cardTemplateId: 'saved', identityRef: 'robot-a', pollSeconds: 30, directMessages: false })
    expect(mergeDingTalkConfig(entry, { directMessages: true }, ' next ')).toEqual({
      cardTemplateId: 'next', identityRef: 'robot-a', pollSeconds: 30, directMessages: true,
    })
    expect(entry.value.config.directMessages).toBe(false)
  })

  it('表单未编辑模板时保留保存前重读到的模板', () => {
    expect(mergeDingTalkConfig(supported({ cardTemplateId: ' latest ' }), {}))
      .toEqual({ cardTemplateId: 'latest' })
  })

  it('支持显式清空模板以恢复文本消息', () => {
    expect(mergeDingTalkConfig(supported({ cardTemplateId: 'saved' }), {}, '  '))
      .toEqual({ cardTemplateId: '' })
  })

  it('旧插件与首次启用不发送不认识的卡片字段', () => {
    expect(mergeDingTalkConfig(undefined, { directMessages: true }, 'template'))
      .toEqual({ directMessages: true })
    expect(mergeDingTalkConfig({ value: { config: { identityRef: 'old', cardTemplateId: 'old' } } }, {}, 'new'))
      .toEqual({ identityRef: 'old' })
  })

  it('允许 200 字符且拒绝超长模板', () => {
    expect(mergeDingTalkConfig(supported({}), {}, 'a'.repeat(200)).cardTemplateId).toHaveLength(200)
    expect(() => mergeDingTalkConfig(supported({}), {}, 'a'.repeat(201))).toThrow('最多 200')
  })
})
