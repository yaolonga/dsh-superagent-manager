import type { RouteState } from '../components/Sidebar'

export const globalPageTitles: Record<string, string> = {
  overview: '总览',
  models: '模型',
  plugins: '插件',
  skills: '技能',
  mcps: 'MCP 服务',
  templates: '工作流模板',
  doctor: '环境与更新',
  bootstrap: '环境与更新',
  updates: '环境与更新',
  agents: '环境与更新',
  'execution-hub': '执行器',
  'server-settings': '服务器配置',
  identity: '身份与渠道',
  faq: '帮助中心',
  new: '新建实例',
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
