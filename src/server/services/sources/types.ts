import type { SourceDescriptor } from '../../../shared/sources.js'
import type { ProjectMeta } from '../../infra/dsh-client.js'

export interface DoctorCheckContext {
  profile: string
  runtimeHome: string
  add: (id: string, title: string, status: 'ok' | 'warn' | 'fail', detail: string, hint?: string) => void
}

export interface SourceScope {
  identityRef: string
  chatIds: string[]
  directMessages: boolean
  broad: boolean
}

export function extractStandardScopeFromMeta(
  meta:
    | {
        identityRef?: string | null
        chatId?: string | null
        chatIds?: string[]
        chats?: { chatId: string }[]
        directMessages?: boolean
        otherChats?: string
      }
    | null
    | undefined,
): SourceScope {
  if (!meta) return { identityRef: 'default', chatIds: [], directMessages: false, broad: false }
  const chatIds = [
    ...(Array.isArray(meta.chatIds) ? meta.chatIds : []),
    ...(Array.isArray(meta.chats) ? meta.chats.map((chat) => chat.chatId) : []),
    ...(meta.chatId ? [meta.chatId] : []),
  ]
    .map((chatId) => String(chatId ?? '').trim())
    .filter(Boolean)
  return {
    identityRef: String(meta.identityRef || '').trim() || 'default',
    chatIds: [...new Set(chatIds)],
    directMessages: Boolean(meta.directMessages),
    broad: meta.otherChats === 'mentions',
  }
}

export function extractStandardScopeFromConfig(config: Record<string, any> | undefined): SourceScope {
  if (!config) return { identityRef: 'default', chatIds: [], directMessages: false, broad: false }
  const chatIds = Array.isArray(config.chats)
    ? [...new Set(config.chats.map((c: any) => String(c?.chatId ?? '').trim()).filter(Boolean))]
    : []
  return {
    identityRef: String(config.identityRef || '').trim() || 'default',
    chatIds,
    directMessages: config.directMessages === true,
    broad: config.otherChats === 'mentions',
  }
}

export interface ServerSourceStrategy {
  descriptor: SourceDescriptor
  /** Validate and enrich source config before writing to /orchestrator/api/settings/source:<id>. */
  prepareConfig(config: Record<string, any>, context: { runtime: string }): void
  /** Extract per-profile conflict tracking scope from project.json. */
  extractConflictScope(project: ProjectMeta): SourceScope
  /** Extract conflict tracking scope from an incoming source config payload. */
  extractConfigScope(config: Record<string, any> | undefined): SourceScope
  /** Optional extra doctor checks when this source is enabled on a profile. */
  extraDoctorCheck?(ctx: DoctorCheckContext): void
}
