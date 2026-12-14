import type { RepositoryRef } from '../../../shared/repositories.js'
import type { ProjectMeta } from '../../infra/dsh-client.js'
import { normalizeRepositoryRef } from './registry.js'

/** 读取统一代码库元数据，并兼容旧版只有 repo/branch 的 GitHub profile。 */
export function readRepositoryRef(project: ProjectMeta): RepositoryRef | null {
  const raw = project.repository
  const repo = raw?.repo ?? project.repo
  if (!repo) return null
  try {
    return normalizeRepositoryRef({
      provider: raw?.provider ?? 'github',
      baseUrl: raw?.baseUrl,
      repo,
      identityRef: raw?.identityRef,
      branch: raw?.branch ?? project.branch,
    })
  } catch {
    return null
  }
}

/** 管理 API 可能回传 Source token；Manager 对外响应始终脱敏。 */
export function redactRepositorySecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => redactRepositorySecrets(item)) as T
  if (!value || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (/token|secret|password|authorization/i.test(key)) {
      out[key] = item ? '••••••' : item
    } else {
      out[key] = redactRepositorySecrets(item)
    }
  }
  return out as T
}
