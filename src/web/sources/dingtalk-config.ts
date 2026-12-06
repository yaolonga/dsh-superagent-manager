export interface DingTalkSourceEntry {
  id?: string
  value?: { config?: Record<string, unknown> }
}

/** 已有来源不能在读取失败时用表单默认值覆盖；成功读取到空列表仍可首次启用。 */
export function resolveDingTalkSourceEntry(
  detail: { settings?: { sources?: DingTalkSourceEntry[] } | null } | null,
  previouslyConfigured: boolean,
): DingTalkSourceEntry | undefined {
  const sources = detail?.settings?.sources
  if (!Array.isArray(sources) && previouslyConfigured) {
    throw new Error('读取现有钉钉配置失败，请等待服务可用后重试，避免覆盖已有配置')
  }
  return Array.isArray(sources) ? sources.find((entry) => entry.id === 'dingtalk') : undefined
}

/** 后端整体替换 config，保存表单前须合并最新运行时配置。 */
export function mergeDingTalkConfig(
  entry: DingTalkSourceEntry | undefined,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  // 卡片已撤下；保存普通消息配置时忽略历史模板字段。
  const { cardTemplateId: _legacyTemplate, ...config } = { ...entry?.value?.config, ...patch }
  return config
}
