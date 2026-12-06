export interface DingTalkSourceEntry {
  id?: string
  fields?: { key: string }[]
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

/** 以运行时声明的字段为准，旧插件不发送它不认识的配置。 */
export function readDingTalkCardSettings(entry?: DingTalkSourceEntry) {
  return {
    cardTemplateSupported: Array.isArray(entry?.fields)
      && entry.fields.some((field) => field.key === 'cardTemplateId'),
    cardTemplateId: typeof entry?.value?.config?.cardTemplateId === 'string'
      ? entry.value.config.cardTemplateId.trim()
      : '',
  }
}

/** 后端整体替换 config，保存表单前须合并最新运行时配置。 */
export function mergeDingTalkConfig(
  entry: DingTalkSourceEntry | undefined,
  patch: Record<string, unknown>,
  cardTemplateId?: string,
): Record<string, unknown> {
  const config = { ...entry?.value?.config, ...patch }
  const settings = readDingTalkCardSettings(entry)
  if (settings.cardTemplateSupported) {
    const template = cardTemplateId?.trim() ?? settings.cardTemplateId
    if (template.length > 200) throw new Error('互动卡片模板 ID 最多 200 个字符')
    config.cardTemplateId = template
  } else {
    delete config.cardTemplateId
  }
  return config
}
