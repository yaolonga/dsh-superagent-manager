import type { RouteState } from '../components/Sidebar'

export const globalPageTitles: Record<string, string> = {
  overview: '总览',
  models: '共享模型',
  plugins: '插件',
  skills: '技能库',
  mcps: 'MCP 服务',
  templates: '工作流模板',
  doctor: '环境',
  bootstrap: '环境',
  updates: '环境',
  identity: '机器人身份',
  faq: '常见问题',
  new: '新建 profile',
}

export function parseHash(): RouteState {
  const parts = location.hash.replace(/^#\/?/, '').split('/')
  if (parts[0] === 'p' && parts[1]) return { kind: 'p', name: parts[1], page: parts[2] || 'overview' }
  return { kind: 'g', page: parts[1] || 'overview' }
}

export function resolvePanelUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null
  try {
    const u = new URL(rawUrl)
    const curHost = window.location.hostname
    if (
      curHost &&
      curHost !== '127.0.0.1' &&
      curHost !== 'localhost' &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
    ) {
      u.hostname = curHost
    }
    return u.toString()
  } catch {
    return rawUrl
  }
}
