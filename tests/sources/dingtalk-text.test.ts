import { describe, expect, it } from 'vitest'
import type { ProfileDetailResponse } from '../../src/shared/types.js'
import { PROFILE_SOURCE_BY_ID } from '../../src/web/sources/strategies.js'

const strategy = PROFILE_SOURCE_BY_ID.dingtalk
const detail = (cardTemplateId: string) =>
  ({
    settings: {
      sources: [
        {
          id: 'dingtalk',
          value: { config: { cardTemplateId, chats: [] } },
          fields: [{ key: 'cardTemplateId', type: 'text' }],
        },
      ],
    },
  }) as unknown as ProfileDetailResponse

describe('钉钉文字消息来源', () => {
  it('旧模板配置和字段不进入当前表单，也不影响文字消息保存', () => {
    const state = strategy.fromSourceData(
      { dingtalk: { cardTemplateId: 'old-template' } },
      detail('x'.repeat(201)),
      true,
    )
    expect(state).not.toHaveProperty('cardTemplateId')
    expect(state).not.toHaveProperty('cardTemplateSupported')
    expect(strategy.validate(state)).toBeNull()
    const saved = strategy.buildSaveArgs(state)
    expect(saved.config).not.toHaveProperty('cardTemplateId')
    expect(saved.meta).not.toHaveProperty('cardTemplateId')
    expect(saved.config.directMessages).toBe(true)
  })

  it('正常保存钉钉群和身份，飞书消息来源保持原样', () => {
    const state = {
      ...strategy.defaultState(true),
      identityRef: 'work',
      chatId: 'cid-team',
      chatName: '项目群',
    }
    const saved = strategy.buildSaveArgs(state)
    expect(saved.config).toMatchObject({
      identityRef: 'work',
      chats: [{ chatId: 'cid-team', name: '项目群', listen: 'mentions' }],
      directMessages: true,
    })
    const feishu = PROFILE_SOURCE_BY_ID.feishu
    expect(feishu.buildSaveArgs(feishu.defaultState(true)).config).not.toHaveProperty('cardTemplateId')
  })
})
