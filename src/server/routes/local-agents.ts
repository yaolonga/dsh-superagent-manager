import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  listLocalAgents,
  previewLocalAgentConfig,
  runLocalAgentAction,
} from '../services/local-agents/index.js'
import { serviceAction } from '../services/profile.js'

interface RouteContext {
  json: (response: ServerResponse, status: number, body: unknown) => void
  readBody: (request: IncomingMessage) => Promise<any>
}

const VALID_AGENT_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/

/** 由主路由统一鉴权；处理本机智能体 CLI 探测、托管安装、升级与卸载。 */
export async function routeLocalAgents(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  context: RouteContext,
): Promise<boolean> {
  if (url.pathname === '/api/local-agents' && req.method === 'GET') {
    const checkUpdates = url.searchParams.get('checkUpdates') === '1'
    context.json(res, 200, await listLocalAgents({ checkUpdates }))
    return true
  }

  const itemPreview = /^\/api\/local-agents\/([^/]+)\/preview$/.exec(url.pathname)
  if (itemPreview && req.method === 'POST') {
    const id = decodeURIComponent(itemPreview[1])
    if (!VALID_AGENT_ID_RE.test(id)) throw new Error(`非法的智能体标识：${id}`)
    const input = await context.readBody(req)
    const preview = await previewLocalAgentConfig(id, {
      authMode: input?.authMode === 'provider' ? 'provider' : 'login',
      providerName: typeof input?.providerName === 'string' ? input.providerName : null,
      model: typeof input?.model === 'string' ? input.model : null,
      catalogModels: Array.isArray(input?.catalogModels) ? input.catalogModels.map(String) : null,
    })
    context.json(res, 200, preview)
    return true
  }

  const itemRestore = /^\/api\/local-agents\/([^/]+)\/restore$/.exec(url.pathname)
  if (itemRestore && req.method === 'POST') {
    const id = decodeURIComponent(itemRestore[1])
    if (!VALID_AGENT_ID_RE.test(id)) throw new Error(`非法的智能体标识：${id}`)
    const input = await context.readBody(req)
    const restartDeps =
      input?.restartIdle === false
        ? undefined
        : { restartProfile: (name: string) => serviceAction(name, 'restart', { origin: 'maintenance' }) }
    const result = await runLocalAgentAction('restore', id, {
      restartIdle: input?.restartIdle !== false,
      restartDeps,
      backupId: typeof input?.backupId === 'string' ? input.backupId : '',
    })
    context.json(res, 200, result)
    return true
  }

  const itemConfig = /^\/api\/local-agents\/([^/]+)\/config$/.exec(url.pathname)
  if (itemConfig && req.method === 'POST') {
    const id = decodeURIComponent(itemConfig[1])
    if (!VALID_AGENT_ID_RE.test(id)) throw new Error(`非法的智能体标识：${id}`)
    const input = await context.readBody(req)
    const restartDeps =
      input?.restartIdle === false
        ? undefined
        : { restartProfile: (name: string) => serviceAction(name, 'restart', { origin: 'maintenance' }) }
    const result = await runLocalAgentAction('configure', id, {
      restartIdle: input?.restartIdle !== false,
      restartDeps,
      configInput: {
        authMode: input?.authMode === 'provider' ? 'provider' : 'login',
        providerName: typeof input?.providerName === 'string' ? input.providerName : null,
        model: typeof input?.model === 'string' ? input.model : null,
        catalogModels: Array.isArray(input?.catalogModels) ? input.catalogModels.map(String) : null,
        restartIdle: input?.restartIdle !== false,
      },
    })
    context.json(res, 200, result)
    return true
  }

  const itemAction = /^\/api\/local-agents\/([^/]+)\/(probe|install|upgrade|uninstall)$/.exec(url.pathname)
  if (itemAction && req.method === 'POST') {
    const id = decodeURIComponent(itemAction[1])
    if (!VALID_AGENT_ID_RE.test(id)) throw new Error(`非法的智能体标识：${id}`)
    const action = itemAction[2] as 'probe' | 'install' | 'upgrade' | 'uninstall'
    const input = await context.readBody(req)
    const restartDeps =
      input?.restartIdle === false
        ? undefined
        : { restartProfile: (name: string) => serviceAction(name, 'restart', { origin: 'maintenance' }) }
    const result = await runLocalAgentAction(action, id, {
      checkUpdate: input?.checkUpdate !== undefined ? Boolean(input.checkUpdate) : action !== 'uninstall',
      restartIdle: input?.restartIdle !== false,
      restartDeps,
    })
    context.json(res, 200, result)
    return true
  }

  const itemDelete = /^\/api\/local-agents\/([^/]+)$/.exec(url.pathname)
  if (itemDelete && req.method === 'DELETE') {
    const id = decodeURIComponent(itemDelete[1])
    if (!VALID_AGENT_ID_RE.test(id)) throw new Error(`非法的智能体标识：${id}`)
    const restartIdle = url.searchParams.get('restartIdle') !== '0'
    const restartDeps = restartIdle
      ? { restartProfile: (name: string) => serviceAction(name, 'restart', { origin: 'maintenance' }) }
      : undefined
    const result = await runLocalAgentAction('uninstall', id, {
      restartIdle,
      restartDeps,
    })
    context.json(res, 200, result)
    return true
  }

  return false
}
