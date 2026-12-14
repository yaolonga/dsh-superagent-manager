import { describe, expect, it } from 'vitest'
import {
  extractStandardScopeFromConfig,
  extractStandardScopeFromMeta,
} from '../src/server/services/sources/types.js'

describe('multi-chat source scope', () => {
  it('keeps every configured chat while trimming and deduplicating metadata', () => {
    expect(
      extractStandardScopeFromMeta({
        chatId: ' oc_legacy ',
        chatIds: ['oc_one', ' oc_two '],
        chats: [{ chatId: 'oc_one' }, { chatId: 'oc_three' }],
        directMessages: true,
        otherChats: 'mentions',
      }),
    ).toEqual({
      identityRef: 'default',
      chatIds: ['oc_one', 'oc_two', 'oc_three', 'oc_legacy'],
      directMessages: true,
      broad: true,
    })
  })

  it('tracks all distinct chat IDs from a plugin config', () => {
    expect(
      extractStandardScopeFromConfig({
        chats: [{ chatId: 'oc_a' }, { chatId: ' oc_b ' }, { chatId: 'oc_a' }, { chatId: '' }],
        directMessages: false,
        otherChats: 'none',
      }),
    ).toEqual({ identityRef: 'default', chatIds: ['oc_a', 'oc_b'], directMessages: false, broad: false })
  })

  it('preserves non-default identityRef when configured', () => {
    expect(
      extractStandardScopeFromMeta({
        identityRef: ' work-bot ',
        chatId: 'oc_work',
      }),
    ).toEqual({
      identityRef: 'work-bot',
      chatIds: ['oc_work'],
      directMessages: false,
      broad: false,
    })
  })
})
