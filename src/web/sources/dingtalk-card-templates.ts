export interface DingTalkCardTemplateScope {
  profileName: string
  identityRef?: string
}

export interface DingTalkCardTemplateStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const STORAGE_PREFIX = 'dsh-superagent-manager:dingtalk-card-templates:v1:'
const MAX_TEMPLATES = 12
const MAX_TEMPLATE_LENGTH = 200

/** 项目和账号共同隔离，JSON 元组避免分隔符碰撞；旧配置沿用 default 账号。 */
export function dingtalkCardTemplateStorageKey(scope: DingTalkCardTemplateScope): string {
  return STORAGE_PREFIX + JSON.stringify([scope.profileName, scope.identityRef?.trim() || 'default'])
}

function browserStorage(): DingTalkCardTemplateStorage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function normalizeTemplates(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const templates = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const template = item.trim()
    if (!template || template.length > MAX_TEMPLATE_LENGTH) continue
    templates.add(template)
    if (templates.size === MAX_TEMPLATES) break
  }
  return [...templates]
}

function parseTemplates(value: string | null): string[] {
  if (!value) return []
  try {
    return normalizeTemplates(JSON.parse(value))
  } catch {
    return []
  }
}

/** 读取不会清理或改写存储，损坏数据和受限浏览器均可继续配置项目。 */
export function loadDingTalkCardTemplates(
  scope: DingTalkCardTemplateScope,
  storage: DingTalkCardTemplateStorage | null = browserStorage(),
): string[] {
  try {
    return parseTemplates(storage?.getItem(dingtalkCardTemplateStorageKey(scope)) ?? null)
  } catch {
    return []
  }
}

/** 仅由用户显式“记住”操作调用；新模板排在最前，保留最近 12 个。 */
export function rememberDingTalkCardTemplate(
  scope: DingTalkCardTemplateScope,
  templateId: string,
  storage: DingTalkCardTemplateStorage | null = browserStorage(),
): { templates: string[]; saved: boolean } {
  let templates: string[] = []
  try {
    if (!storage) return { templates, saved: false }
    templates = parseTemplates(storage.getItem(dingtalkCardTemplateStorageKey(scope)))
    const template = templateId.trim()
    if (!template || template.length > MAX_TEMPLATE_LENGTH) return { templates, saved: false }
    const next = normalizeTemplates([template, ...templates])
    storage.setItem(dingtalkCardTemplateStorageKey(scope), JSON.stringify(next))
    return { templates: next, saved: true }
  } catch {
    return { templates, saved: false }
  }
}
