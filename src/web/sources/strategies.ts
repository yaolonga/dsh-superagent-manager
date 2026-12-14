import { SOURCE_BY_ID, type SourceDescriptor, type SourceId } from '@shared/sources'
import type { FeishuChat, FeishuChatsResponse, ProfileDetailResponse } from '@shared/types'
import { client } from '../api/client'

export interface ProfileSourceState {
  enabled: boolean
  identityRef: string
  chatId: string
  chatName: string
  listen: string
  directMessages: boolean
  allGroups: boolean
  syncChat: string
  chats: { chatId: string; name: string; listen: string }[]
}

function savedChats(config: any, legacy?: { chatId?: string; name?: string; listen?: string }) {
  if (Array.isArray(config?.chats) && config.chats.length) {
    return config.chats
      .map((chat: any) => ({
        chatId: String(chat?.chatId ?? '').trim(),
        name: String(chat?.name ?? '').trim(),
        listen: String(chat?.listen ?? 'mentions'),
      }))
      .filter((chat: { chatId: string }) => chat.chatId)
  }
  return legacy?.chatId
    ? [{ chatId: legacy.chatId, name: legacy.name ?? '', listen: legacy.listen ?? 'mentions' }]
    : []
}

function currentChats(state: ProfileSourceState) {
  if (state.chats.length) return state.chats
  return state.chatId.trim()
    ? [{ chatId: state.chatId.trim(), name: state.chatName.trim(), listen: state.listen }]
    : []
}

export interface ProfileSourceStrategy {
  descriptor: SourceDescriptor
  chatIdLabel: string
  chatIdPlaceholder: string
  overlayHint: string
  credentialHint?: string
  allGroupsHint: string
  supportsChatPicker: boolean
  fetchChats?: (identityRef?: string) => Promise<FeishuChatsResponse>
  discoverChat?: (
    identityRef?: string,
  ) => Promise<{ ok: boolean; chat?: FeishuChat; user?: { id: string; name: string }; error?: string }>
  supportsAllowedPicker?: boolean
  fetchAllowedUsers?: () => Promise<{ ok: boolean; users: { id: string; name: string }[] }>
  chatEmptyHint?: string
  supportsSyncChat: boolean
  supportsDirectMessages: boolean
  defaultState: (enabledOnProfile: boolean) => ProfileSourceState
  fromSourceData: (
    proj: any,
    detail: ProfileDetailResponse | null,
    enabledOnProfile: boolean,
  ) => ProfileSourceState
  validate: (state: ProfileSourceState) => string | null
  buildSaveArgs: (
    state: ProfileSourceState,
    runtime?: string,
  ) => {
    extraPayload?: Record<string, any>
    config: Record<string, any>
    meta: Record<string, any>
  }
}

const feishuStrategy: ProfileSourceStrategy = {
  descriptor: SOURCE_BY_ID.feishu,
  chatIdLabel: '群（必选）',
  chatIdPlaceholder: 'oc_…',
  overlayHint: '会在 machine 覆盖层加上 dsh-superagent-feishu 行',
  allGroupsHint: '接收所有群的 @（不选群时用这个）——同一条 @ 会同时进入所有开着的 profile。',
  supportsChatPicker: true,
  fetchChats: (identityRef) => client.feishuChats(identityRef),
  chatEmptyHint: '读不到群列表，可手动填 oc_…',
  supportsSyncChat: true,
  supportsDirectMessages: true,
  defaultState: (enabledOnProfile) => ({
    enabled: enabledOnProfile,
    identityRef: 'default',
    chatId: '',
    chatName: '',
    listen: 'mentions',
    directMessages: false,
    allGroups: false,
    syncChat: '',
    chats: [],
  }),
  fromSourceData: (proj, detail, enabledOnProfile) => {
    const fs = proj?.feishu ?? null
    const fsEntry = (detail?.settings?.sources ?? []).find((s: any) => s.id === 'feishu')
    const fsCfg = fsEntry?.value?.config
    return {
      enabled: Boolean(fs) || enabledOnProfile,
      identityRef: fs?.identityRef || 'default',
      chatId: fs?.chatId ?? fsCfg?.chats?.[0]?.chatId ?? '',
      chatName: fs?.name ?? fsCfg?.chats?.[0]?.name ?? '',
      listen: fs?.listen ?? fsCfg?.chats?.[0]?.listen ?? 'mentions',
      directMessages: fs?.directMessages ?? fsCfg?.directMessages ?? false,
      allGroups: (fs?.otherChats ?? fsCfg?.otherChats) === 'mentions',
      syncChat: detail?.settings?.blocks?.policy?.value?.sources?.feishu?.syncChat ?? (detail?.settings ? '' : fs?.syncChat ?? ''),
      chats: savedChats(fsCfg, fs ?? undefined),
    }
  },
  validate: (state) => {
    if (state.enabled && !state.directMessages && !state.chatId.trim() && !state.allGroups) {
      return '飞书来源至少要开启私聊、选一个群或勾选「接收所有群的 @」'
    }
    if (state.enabled && state.chatId.trim() && !/^oc_[A-Za-z0-9]+$/.test(state.chatId.trim())) {
      return '群 chat id 要以 oc_ 开头'
    }
    if (state.syncChat.trim() && !/^oc_[A-Za-z0-9]+$/.test(state.syncChat.trim())) {
      return '名单同步群要以 oc_ 开头'
    }
    return null
  },
  buildSaveArgs: (state, runtime) => ({
    extraPayload: state.enabled ? { syncChat: state.syncChat.trim() } : undefined,
    config: {
      identityRef: state.identityRef || 'default',
      cli: `${runtime ?? ''}/bin/lark-bot`,
      chats: state.enabled ? currentChats(state) : [],
      directMessages: state.enabled && state.directMessages,
      otherChats: state.enabled && state.allGroups ? 'mentions' : 'none',
    },
    meta: {
      identityRef: state.identityRef || 'default',
      chatId: state.chatId.trim() || null,
      name: state.chatName.trim(),
      listen: state.listen,
      syncChat: state.syncChat.trim() || null,
      directMessages: state.directMessages,
      otherChats: state.allGroups ? 'mentions' : 'none',
      chats: currentChats(state),
    },
  }),
}

const dingtalkStrategy: ProfileSourceStrategy = {
  descriptor: SOURCE_BY_ID.dingtalk,
  chatIdLabel: '群 openConversationId（可选）',
  chatIdPlaceholder: 'cidxxxxxxxxxxxxxxxx==',
  overlayHint: '会在 machine 覆盖层加上 dsh-superagent-dingtalk 行（Stream 长连接模式）',
  credentialHint:
    '钉钉应用的 Client ID / Secret 在左侧「机器人身份」页全局配置一次即可。若下拉框暂无目标群，无需开启「所有群的 @」，点击「监听 @」并在群里 @机器人 发一条消息即可自动获取（不会触发工单）。',
  allGroupsHint: '接收所有群的 @（不填群 ID 时用这个）——同一条 @ 会同时进入所有开着的 profile。',
  supportsChatPicker: true,
  fetchChats: () => client.dingtalkChats(),
  discoverChat: (identityRef) => client.discoverDingtalkChat(identityRef),
  supportsAllowedPicker: true,
  fetchAllowedUsers: () => client.dingtalkUsers(),
  chatEmptyHint: '暂无已记录的钉钉群，点右侧「监听 @」并在群里 @机器人 获取（也可手填 cid…）',
  supportsSyncChat: false,
  supportsDirectMessages: true,
  defaultState: (enabledOnProfile) => ({
    enabled: enabledOnProfile,
    identityRef: 'default',
    chatId: '',
    chatName: '',
    listen: 'mentions',
    directMessages: true,
    allGroups: false,
    syncChat: '',
    chats: [],
  }),
  fromSourceData: (proj, detail, enabledOnProfile) => {
    const dt = proj?.dingtalk ?? null
    const dtEntry = (detail?.settings?.sources ?? []).find((s: any) => s.id === 'dingtalk')
    const dtCfg = dtEntry?.value?.config
    return {
      enabled: Boolean(dt) || enabledOnProfile,
      identityRef: dt?.identityRef || 'default',
      chatId: dt?.chatId ?? dtCfg?.chats?.[0]?.chatId ?? '',
      chatName: dt?.name ?? dtCfg?.chats?.[0]?.name ?? '',
      listen: dt?.listen ?? dtCfg?.chats?.[0]?.listen ?? 'mentions',
      directMessages: dt?.directMessages ?? dtCfg?.directMessages ?? true,
      allGroups: (dt?.otherChats ?? dtCfg?.otherChats) === 'mentions',
      syncChat: '',
      chats: savedChats(
        dtCfg,
        dt
          ? {
              chatId: dt.chatId ?? undefined,
              name: dt.name,
              listen: dt.listen,
            }
          : undefined,
      ),
    }
  },
  validate: (state) => {
    if (state.enabled && !state.directMessages && !state.chatId.trim() && !state.allGroups) {
      return '钉钉来源至少要开启私聊、指定群或所有群的 @ 中的一项'
    }
    return null
  },
  buildSaveArgs: (state) => ({
    config: {
      identityRef: state.identityRef || 'default',
      chats: state.enabled ? currentChats(state) : [],
      directMessages: state.enabled && state.directMessages,
      otherChats: state.enabled && state.allGroups ? 'mentions' : 'none',
    },
    meta: {
      identityRef: state.identityRef || 'default',
      chatId: state.chatId.trim() || null,
      name: state.chatName.trim(),
      listen: state.listen,
      directMessages: state.directMessages,
      otherChats: state.allGroups ? 'mentions' : 'none',
      chats: currentChats(state),
    },
  }),
}

export const PROFILE_SOURCE_STRATEGIES: readonly ProfileSourceStrategy[] = [feishuStrategy, dingtalkStrategy]

export const PROFILE_SOURCE_BY_ID: Record<SourceId, ProfileSourceStrategy> = Object.fromEntries(
  PROFILE_SOURCE_STRATEGIES.map((s) => [s.descriptor.id, s]),
) as Record<SourceId, ProfileSourceStrategy>
