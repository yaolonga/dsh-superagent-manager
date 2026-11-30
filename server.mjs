import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runChecks, runProfileChecks } from './checks.mjs'
import {
  DEFAULT_MARKET_INDEX, catalogPath, downloadPlugins, envHasKey, listDownloaded, readCatalog,
  readProviders, removeDownloaded, removeProvider, saveProvider, searchMarket, setMarketIndexes,
  setProviderKey, storePath, validateSpec,
} from './catalog.mjs'
import {
  HERE,
  RUNTIME,
  PATHS,
  DSH_HOME,
  PROFILES,
  PROJECTS,
  LOGS,
  MODELS,
  PORT,
  TOKEN,
  CHILD_ENV,
  run,
  list,
  readOverlay,
  readProject,
  readProfilePackage,
  panelToken,
  health,
  readModels,
  writeDefaultModel,
  management,
  detail,
  normalizeKey,
  keyFromEnv,
  fetchProviderModels,
  platformInfo,
  uploadPlugin,
  setFeishuRow,
  profileSource,
  restartIdleProfiles,
  overview,
  createProfile,
  discardProfile,
  pruneLogs,
  serviceAction,
  syncPlugins,
  removeProfile,
  identity,
  saveGithubToken,
  saveFeishuApp,
  waitReady,
  sourceConflicts,
  listFeishuChats,
  saveFeishuSyncChat,
  probeFeishu,
  startCreateProfile,
  readCreateJob,
  sweepStrayFlows,
  startGithubDeviceFlow,
  githubDeviceStatus,
  cancelGithubDeviceFlow,
  startFeishuDeviceFlow,
  feishuDeviceStatus,
  checkGithubRepo,
  saveProfileModel,
  saveProfileAlias,
  pruneArchive,
} from './src/core.mjs'

/* ---------- HTTP ---------- */

const json = (res, status, body) => {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(payload)
}

/** Reads a static file; a missing asset must not crash the process mid-response. */
const readAsset = (dir, name) => {
  try {
    return readFileSync(join(HERE, dir, name))
  } catch (error) {
    console.error(`static read failed: ${dir}/${name}: ${error.message}`)
    return Buffer.from(`/* missing asset: ${name} */`)
  }
}

const TOKEN_BUF = Buffer.from(TOKEN)

const authed = req => {
  const header = req.headers.cookie ?? ''
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() !== 'pm-token') continue
    const value = Buffer.from(part.slice(eq + 1).trim())
    if (value.length === TOKEN_BUF.length && timingSafeEqual(value, TOKEN_BUF)) return true
  }
  return false
}

const assertProfileName = raw => {
  const name = decodeURIComponent(raw)
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.includes('..')) {
    throw new Error(`非法的 profile 名：${name}`)
  }
  return name
}

const body = async (req, limit = 4 * 1024 * 1024) => {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('请求体超过 4MB 上限')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  return text ? JSON.parse(text) : {}
}

/** Reads a raw upload body, capped. */
async function rawBody(req, limit = 64 * 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('上传超过 64MB 上限')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
  try {
    if (url.pathname === '/') {
      if (url.searchParams.get('token') === TOKEN) {
        res.writeHead(303, { 'location': '/', 'set-cookie': `pm-token=${TOKEN}; Path=/; HttpOnly; SameSite=Strict` })
        res.end()
        return
      }
      if (!authed(req)) {
        res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('open the URL printed by the server (it carries the token)\n')
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(readAsset('public', 'index.html'))
      return
    }

    // Static assets the page loads (design tokens, styles, script).
    const ASSETS = { '/app.css': 'text/css', '/app.js': 'text/javascript', '/tokens.css': 'text/css' }
    if (ASSETS[url.pathname]) {
      if (!authed(req)) { res.writeHead(401); res.end(); return }
      res.writeHead(200, { 'content-type': `${ASSETS[url.pathname]}; charset=utf-8`, 'cache-control': 'no-store' })
      res.end(readAsset('public', url.pathname.slice(1)))
      return
    }

    if (!url.pathname.startsWith('/api/')) {
      res.writeHead(404); res.end(); return
    }
    if (!authed(req)) { json(res, 401, { error: 'unauthorized' }); return }

    if (req.method === 'GET' && url.pathname === '/api/overview') {
      json(res, 200, await overview()); return
    }
    if (req.method === 'GET' && url.pathname === '/api/feishu/probe') {
      json(res, 200, await probeFeishu()); return
    }
    if (req.method === 'GET' && url.pathname === '/api/feishu/chats') {
      json(res, 200, await listFeishuChats()); return
    }
    const syncChat = /^\/api\/profile\/([^/]+)\/feishu-sync$/.exec(url.pathname)
    if (syncChat && req.method === 'POST') {
      const name = assertProfileName(syncChat[1])
      const input = await body(req)
      const overlay = readOverlay(name)
      json(res, 200, await saveFeishuSyncChat(name, overlay.port, input.syncChat)); return
    }
    if (req.method === 'GET' && url.pathname === '/api/conflicts') {
      json(res, 200, { conflicts: await sourceConflicts() }); return
    }
    if (req.method === 'GET' && url.pathname === '/api/identity') {
      json(res, 200, await identity({ fresh: url.searchParams.get('fresh') === '1' })); return
    }
    if (req.method === 'POST' && url.pathname === '/api/identity/github') {
      const input = await body(req)
      json(res, 200, await saveGithubToken(input.token)); return
    }
    if (req.method === 'POST' && url.pathname === '/api/github/check-repo') {
      const input = await body(req)
      json(res, 200, await checkGithubRepo(input.repo)); return
    }
    if (req.method === 'POST' && url.pathname === '/api/archive/prune') {
      const input = await body(req)
      json(res, 200, await pruneArchive(input.days ?? 7)); return
    }
    if (req.method === 'POST' && url.pathname === '/api/identity/github/device') {
      json(res, 200, await startGithubDeviceFlow()); return
    }
    if (req.method === 'POST' && url.pathname === '/api/identity/feishu/device') {
      json(res, 200, await startFeishuDeviceFlow()); return
    }
    const feishuDevice = /^\/api\/identity\/feishu\/device\/([a-f0-9]+)$/.exec(url.pathname)
    if (feishuDevice) {
      if (req.method === 'DELETE') { json(res, 200, cancelGithubDeviceFlow(feishuDevice[1])); return }
      json(res, 200, feishuDeviceStatus(feishuDevice[1])); return
    }
    const device = /^\/api\/identity\/github\/device\/([a-f0-9]+)$/.exec(url.pathname)
    if (device) {
      if (req.method === 'DELETE') { json(res, 200, cancelGithubDeviceFlow(device[1])); return }
      json(res, 200, githubDeviceStatus(device[1])); return
    }
    if (req.method === 'POST' && url.pathname === '/api/identity/feishu') {
      const input = await body(req)
      json(res, 200, await saveFeishuApp(input.appId, input.appSecret, input.brand)); return
    }
    if (req.method === 'GET' && url.pathname === '/api/platform') {
      json(res, 200, await platformInfo()); return
    }
    if (req.method === 'POST' && url.pathname === '/api/plugin/upload') {
      const buffer = await rawBody(req)
      json(res, 200, await uploadPlugin(url.searchParams.get('filename') ?? '', buffer)); return
    }
    if (req.method === 'GET' && url.pathname === '/api/doctor') {
      json(res, 200, await runChecks(RUNTIME)); return
    }
    if (req.method === 'GET' && url.pathname === '/api/catalog') {
      const providers = readProviders(RUNTIME)
      // Tell the UI whether a key is already on file, so "留空则不修改" is meaningful.
      providers.providers = providers.providers.map(provider => ({
        ...provider, keyConfigured: envHasKey(RUNTIME, provider.apiKeyEnv),
      }))
      json(res, 200, {
        catalog: readCatalog(RUNTIME),
        downloaded: listDownloaded(RUNTIME),
        providers,
        catalogPath: catalogPath(RUNTIME),
        storePath: storePath(RUNTIME),
        defaultIndex: DEFAULT_MARKET_INDEX,
      }); return
    }
    if (req.method === 'GET' && url.pathname === '/api/market') {
      json(res, 200, await searchMarket(RUNTIME, url.searchParams.get('q') ?? '', Number(url.searchParams.get('limit') ?? 40))); return
    }
    if (req.method === 'POST' && url.pathname === '/api/plugin/validate') {
      const input = await body(req)
      json(res, 200, { checks: await Promise.all((input.specs ?? []).map(spec => validateSpec(RUNTIME, spec))) }); return
    }
    if (req.method === 'POST' && url.pathname === '/api/plugin/download') {
      const input = await body(req)
      json(res, 200, await downloadPlugins(RUNTIME, input.specs ?? [], input.source ?? 'manual')); return
    }
    if (req.method === 'POST' && url.pathname === '/api/plugin/remove') {
      const input = await body(req)
      json(res, 200, await removeDownloaded(RUNTIME, String(input.name ?? ''))); return
    }
    if (req.method === 'POST' && url.pathname === '/api/catalog/market') {
      const input = await body(req)
      json(res, 200, { market: setMarketIndexes(RUNTIME, Array.isArray(input.indexes) ? input.indexes : []) }); return
    }
    if (req.method === 'POST' && url.pathname === '/api/provider') {
      const input = await body(req)
      const provider = input.provider ?? {}
      if (input.key && provider.apiKeyEnv) setProviderKey(RUNTIME, provider.apiKeyEnv, String(input.key))
      const providers = saveProvider(RUNTIME, provider)
      const restarted = input.restart === false ? { restarted: [], skipped: [] }
        : await restartIdleProfiles([String(provider.name ?? '')].filter(Boolean))
      json(res, 200, { providers, ...restarted }); return
    }
    if (req.method === 'POST' && url.pathname === '/api/provider/remove') {
      const input = await body(req)
      const providers = removeProvider(RUNTIME, String(input.name ?? ''))
      const restarted = input.restart === false ? { restarted: [], skipped: [] }
        : await restartIdleProfiles([String(input.name ?? '')].filter(Boolean))
      json(res, 200, { providers, ...restarted }); return
    }
    if (req.method === 'POST' && url.pathname === '/api/provider/models') {
      // Load a provider's model list from its own /models endpoint.
      const input = await body(req)
      json(res, 200, await fetchProviderModels(
        String(input.baseURL ?? ''), String(input.apiKeyEnv ?? ''), String(input.key ?? ''), String(input.api ?? ''))); return
    }
    if (req.method === 'POST' && url.pathname === '/api/profile') {
      json(res, 200, await createProfile(await body(req))); return
    }
    // Watched creation: start returns an id at once, the UI polls the steps.
    if (req.method === 'POST' && url.pathname === '/api/profile/jobs') {
      json(res, 200, startCreateProfile(await body(req))); return
    }
    const job = /^\/api\/profile\/jobs\/([a-f0-9]+)$/.exec(url.pathname)
    if (job && req.method === 'GET') { json(res, 200, readCreateJob(job[1])); return }
    const action = /^\/api\/profile\/([^/]+)\/(service|plugins|remove|logs|detail|source|doctor|model|alias)$/.exec(url.pathname)
    if (action) {
      const name = assertProfileName(action[1])
      const input = req.method === 'POST' ? await body(req) : {}
      if (action[2] === 'detail') { json(res, 200, await detail(name)); return }
      if (action[2] === 'doctor') { json(res, 200, await runProfileChecks(RUNTIME, name)); return }
      if (action[2] === 'model' && req.method === 'POST') {
        json(res, 200, saveProfileModel(name, input.provider, input.model)); return
      }
      if (action[2] === 'alias' && req.method === 'POST') {
        json(res, 200, saveProfileAlias(name, input.alias)); return
      }
      if (action[2] === 'source') {
        const overlay = readOverlay(name)
        // Toggling the Feishu plugin row is a deployment change: restart so the source
        // exists before its configuration is written — and skip the write when disabling,
        // because the source is gone as soon as the row is removed.
        if (req.method === 'POST' && typeof input.feishuRow === 'boolean') {
          const { enabled, changed } = setFeishuRow(name, input.feishuRow)
          if (changed) {
            await serviceAction(name, 'restart')
            await waitReady(name)
          }
          if (!enabled) {
            const meta = readProject(name)
            writeFileSync(join(PROJECTS, name, 'project.json'), JSON.stringify({ ...meta, feishu: null }, null, 2) + '\n')
            json(res, 200, { disabled: true, restarted: changed, sources: (await profileSource(name, overlay.port))?.sources ?? [] })
            return
          }
        }
        const result = await profileSource(name, overlay.port, req.method === 'POST' ? input : undefined)
        if (req.method === 'POST' && input.restart !== false) {
          await serviceAction(name, 'restart')
          result.restarted = true
        }
        json(res, 200, result); return
      }
      if (action[2] === 'service') { json(res, 200, await serviceAction(name, input.action)); return }
      if (action[2] === 'plugins') { json(res, 200, await syncPlugins(name, input.reference)); return }
      if (action[2] === 'remove') { json(res, 200, await removeProfile(name, input.confirm)); return }
      if (action[2] === 'logs') {
        const files = list(LOGS).filter(e => e.isFile() && e.name.includes(`-${name}-`))
          .map(e => ({ name: e.name, at: statSync(join(LOGS, e.name)).mtimeMs })).sort((a, b) => b.at - a.at)
        const requested = url.searchParams.get('file')
        const chosen = (requested && files.find(f => f.name === requested)) || files[0]
        const lines = Math.min(1000, Math.max(50, Number(url.searchParams.get('lines') || 200) || 200))
        const tail = chosen ? readFileSync(join(LOGS, chosen.name), 'utf8').split('\n').slice(-lines).join('\n') : '（没有日志）'
        json(res, 200, { file: chosen?.name ?? null, files: files.map(f => f.name), tail }); return
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/models') {
      const input = await body(req)
      const provider = String(input.provider ?? '').trim()
      const model = String(input.model ?? '').trim()
      if (!provider || !model) throw new Error('provider 和 model 都要填')
      writeDefaultModel(provider, model)
      // Only profiles that actually use this provider need to restart.
      const restarted = input.restart === false ? { restarted: [], skipped: [] } : await restartIdleProfiles([provider])
      json(res, 200, { saved: true, provider, model, ...restarted }); return
    }
    json(res, 404, { error: 'not found' })
  } catch (error) {
    json(res, 400, { error: String(error?.message ?? error) })
  }
})

/* A long-running manager must not die on one bad request: log and keep serving. */
process.on('unhandledRejection', reason => {
  console.error('[unhandledRejection]', reason instanceof Error ? reason.stack : reason)
})
process.on('uncaughtException', error => {
  console.error('[uncaughtException]', error instanceof Error ? error.stack : error)
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`dsh-profile-manager: http://127.0.0.1:${PORT}/?token=${TOKEN}`)
  console.log(`runtime: ${RUNTIME}`)
  const pruned = pruneLogs()
  if (pruned) console.log(`pruned ${pruned} old profile logs`)
  // Interactive auth flows from an earlier run would keep rewriting the shared CLI config.
  const swept = sweepStrayFlows()
  if (swept.length) console.log(`swept stray auth flows: ${swept.join(', ')}`)
})

// Request log: the only way to tell afterwards whether the UI stalled on the server or in
// the browser. Slow requests are called out so a blocking operation is obvious.
const SLOW_MS = 2000
const startedAt = new Map()
server.prependListener('request', (req, res) => {
  startedAt.set(req, Date.now())
  res.on('finish', () => {
    const ms = Date.now() - (startedAt.get(req) ?? Date.now())
    startedAt.delete(req)
    const line = `${new Date().toISOString()} ${req.method} ${req.url?.split('?')[0]} ${res.statusCode} ${ms}ms`
    if (ms >= SLOW_MS) console.log(`SLOW ${line}`)
    else if (res.statusCode >= 400) console.log(`ERR  ${line}`)
    else if (process.env.PM_VERBOSE) console.log(line)
  })
})

