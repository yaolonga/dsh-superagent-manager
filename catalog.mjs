/**
 * Shared resources for the profile manager.
 *
 *  - `downloaded` is the local plugin library: every entry is really fetched into
 *    <runtime>/plugin-store by pnpm, so creating a profile with it needs no network.
 *  - `market`  is the searchable catalog (DSH format 1 index), shipped with a default
 *    index so search works out of the box.
 *  - providers are the shared model providers defined in <runtime>/models.patch.yml.
 *
 * Only downloaded plugins are offered when creating a profile.
 */
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { layout } from './config.mjs'

export const DEFAULT_MARKET_INDEX = 'https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json'

const readJson = file => {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined }
}

/** run a child process; `extraEnv` usually carries the runtime's PATH (npm/pnpm are shebang scripts) */
const run = (cmd, args, cwd, timeout = 180_000, extraEnv = {}) => new Promise(resolve => {
  execFile(cmd, args, {
    cwd, timeout, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, ...extraEnv },
  }, (error, stdout, stderr) => {
    resolve({ ok: !error, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() })
  })
})

/** PATH that resolves the runtime's own node/npm/pnpm. */
const runtimeEnv = root => ({ PATH: `${join(layout(root).node, 'bin')}:${process.env.PATH ?? ''}` })

/* ---------- catalog file ---------- */

export const catalogPath = root => layout(root).catalogFile
export const storePath = root => layout(root).pluginStore

export function readCatalog(runtime) {
  const stored = readJson(catalogPath(runtime))
  const catalog = stored ?? { version: 2, downloaded: [], market: { indexes: [DEFAULT_MARKET_INDEX] }, updatedAt: null }
  delete catalog.plugins
  catalog.version = 2
  catalog.downloaded ??= []
  catalog.market ??= { indexes: [DEFAULT_MARKET_INDEX] }
  if (!Array.isArray(catalog.market.indexes) || catalog.market.indexes.length === 0) {
    catalog.market.indexes = [DEFAULT_MARKET_INDEX]
  }
  return catalog
}

export function writeCatalog(runtime, catalog) {
  const path = catalogPath(runtime)
  mkdirSync(dirname(path), { recursive: true })
  catalog.updatedAt = new Date().toISOString()
  writeFileSync(path, JSON.stringify(catalog, null, 2) + '\n')
  return catalog
}

/* ---------- local plugin store ---------- */

function ensureStore(runtime) {
  const dir = storePath(runtime)
  mkdirSync(dir, { recursive: true })
  const manifest = join(dir, 'package.json')
  if (!existsSync(manifest)) {
    writeFileSync(manifest, JSON.stringify({ name: 'dsh-plugin-store', private: true, version: '0.0.0' }, null, 2) + '\n')
  }
  return dir
}

/** Installed specs in the local store, read from its manifest. */
export function storePlugins(runtime) {
  const manifest = readJson(join(storePath(runtime), 'package.json'))
  const dependencies = manifest?.dependencies ?? {}
  return Object.entries(dependencies).map(([name, version]) => ({
    name,
    version: String(version),
    spec: String(version).startsWith('link:') ? `link:${String(version).slice(5)}` : `${name}@${version}`,
  }))
}

/** Package name of an install spec: `pkg@1.2`, `@scope/pkg@1.2`, `link:/path`, `git+…`. */
export function specName(spec) {
  const text = String(spec ?? '').trim()
  if (text.startsWith('link:')) return text.slice(5).replace(/\/+$/, '').split('/').pop()
  if (text.startsWith('git+') || text.startsWith('github:')) return text.split('#')[0].split('/').pop()
  const at = text.lastIndexOf('@')
  return at > 0 ? text.slice(0, at) : text
}

const NPM_NAME = /^(@[a-z0-9][a-z0-9-._~]*\/)?[a-z0-9][a-z0-9-._~]*$/
const VERSION_PART = /^[A-Za-z0-9][A-Za-z0-9.+_-]*$/

/**
 * Validates a spec before downloading it: syntax, then registry existence, then
 * whether the package declares itself a DSH plugin (a warning, not a refusal).
 */
export async function validateSpec(runtime, rawSpec) {
  const spec = String(rawSpec ?? '').trim()
  if (!spec) return { ok: false, spec, error: '规格为空' }

  if (spec.startsWith('link:')) {
    const target = spec.slice(5)
    if (!target.startsWith('/')) return { ok: false, spec, error: 'link: 后面必须是以 / 开头的绝对路径' }
    if (!existsSync(join(target, 'package.json'))) return { ok: false, spec, error: `${target} 下没有 package.json` }
    const pkg = readJson(join(target, 'package.json'))
    return {
      ok: true, spec, name: pkg?.name ?? specName(spec), version: pkg?.version ?? 'local',
      isDshPlugin: Boolean(pkg?.dsh), note: pkg?.dsh ? '' : '没有 dsh 字段，可能不是 DSH 插件',
    }
  }

  const at = spec.lastIndexOf('@')
  const name = at > 0 ? spec.slice(0, at) : spec
  const version = at > 0 ? spec.slice(at + 1) : ''
  if (!NPM_NAME.test(name)) return { ok: false, spec, name, error: `不是合法的 npm 包名：${name}` }
  if (version && !VERSION_PART.test(version)) return { ok: false, spec, name, error: `版本号不合法：${version}` }

  const npm = join(layout(runtime).node, 'bin', 'npm')
  const listed = await run(npm, ['view', spec, '--json'], runtime, 90_000, runtimeEnv(runtime))
  if (!listed.ok) {
    const reason = (listed.stderr || listed.stdout).split('\n').filter(Boolean).slice(-1)[0] ?? ''
    return { ok: false, spec, name, error: `npm 上找不到 ${spec}${reason ? `（${reason.slice(0, 120)}）` : ''}` }
  }
  let meta
  try { meta = JSON.parse(listed.stdout.split('\n').filter(Boolean).pop()) } catch { meta = undefined }
  const isDshPlugin = Boolean(meta?.dsh) || (Array.isArray(meta?.keywords) && meta.keywords.includes('dsh-plugin'))
  return {
    ok: true, spec, name: meta?.name ?? name,
    version: meta?.version ?? (version || 'latest'),
    isDshPlugin,
    note: isDshPlugin ? '' : '这个包没有声明 dsh 字段，安装后可能不会被 DSH 加载',
    title: typeof meta?.description === 'string' ? meta.description.slice(0, 120) : '',
  }
}

/** Downloads specs into the local store; every spec must validate first. */
export async function downloadPlugins(runtime, specs, source = 'manual') {
  const validated = []
  const rejected = []
  for (const spec of specs) {
    const result = await validateSpec(runtime, spec)
    if (result.ok) validated.push(result)
    else rejected.push({ spec, error: result.error })
  }
  if (rejected.length) return { ok: false, rejected, downloaded: [] }

  const dir = ensureStore(runtime)
  // Run the CLI's pinned pnpm through node: the bare `pnpm` shim goes through
  // Corepack, which tries to download another pnpm and fails without output.
  const node = join(layout(runtime).node, 'bin', 'node')
  const pnpm = join(layout(runtime).dsh, 'lib', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
  const added = await run(node, [pnpm, 'add', '--dir', dir, ...validated.map(item => item.spec)], runtime, 15 * 60_000, runtimeEnv(runtime))
  if (!added.ok) {
    const detail = (added.stderr || added.stdout).split('\n').filter(Boolean).slice(-3).join(' ')
    return { ok: false, rejected: [{ spec: validated.map(v => v.spec).join(' '), error: detail || '安装失败（pnpm 没有输出）' }], downloaded: [] }
  }

  const catalog = readCatalog(runtime)
  for (const item of validated) {
    const existing = catalog.downloaded.find(entry => entry.name === item.name)
    const record = {
      name: item.name, spec: item.spec, version: item.version,
      title: item.title ?? existing?.title ?? '', source,
      downloadedAt: new Date().toISOString(),
    }
    if (existing) Object.assign(existing, record)
    else catalog.downloaded.push(record)
  }
  writeCatalog(runtime, catalog)
  return {
    ok: true, rejected: [], downloaded: validated.map(item => item.spec),
    warnings: validated.filter(item => item.note).map(item => `${item.spec}：${item.note}`),
  }
}

export async function removeDownloaded(runtime, name) {
  if (!name) throw new Error('缺少插件名')
  const entry = readCatalog(runtime).downloaded.find(item => item.name === name)
  if (entry?.core) throw new Error(`${name} 是核心插件，不能移除`)
  const dir = ensureStore(runtime)
  const node = join(layout(runtime).node, 'bin', 'node')
  const pnpm = join(layout(runtime).dsh, 'lib', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
  await run(node, [pnpm, 'remove', '--dir', dir, name], runtime, 180_000, runtimeEnv(runtime))
  const catalog = readCatalog(runtime)
  catalog.downloaded = catalog.downloaded.filter(entry => entry.name !== name)
  writeCatalog(runtime, catalog)
  return { removed: name }
}

/**
 * What the library advertises: catalog entries first (they carry titles and notes),
 * then anything physically present in the store. `present` says whether the bytes are
 * actually cached here — some plugins can only be installed inside a profile because
 * their peer ranges are unsatisfiable on the public registry.
 */
export function listDownloaded(runtime) {
  const catalog = readCatalog(runtime)
  const physical = new Map(storePlugins(runtime).map(item => [item.name, item]))
  const out = []
  for (const meta of catalog.downloaded) {
    const item = physical.get(meta.name)
    out.push({
      name: meta.name,
      version: item?.version ?? meta.version ?? '',
      spec: meta.spec,
      title: meta.title ?? '',
      source: meta.source ?? 'store',
      note: meta.note ?? '',
      core: Boolean(meta.core),
      present: Boolean(item) || Boolean(meta.core),
    })
    physical.delete(meta.name)
  }
  for (const item of physical.values()) {
    out.push({ name: item.name, version: item.version, spec: item.spec, title: '', source: 'store', note: '', core: false, present: true })
  }
  return out
}

/** Records library entries without touching pnpm (used for preset / profile-only plugins). */
export function rememberDownloaded(runtime, entries) {
  const catalog = readCatalog(runtime)
  for (const entry of entries) {
    const existing = catalog.downloaded.find(item => item.name === entry.name)
    const record = { downloadedAt: new Date().toISOString(), ...entry }
    if (existing) Object.assign(existing, record)
    else catalog.downloaded.push(record)
  }
  writeCatalog(runtime, catalog)
  return catalog
}

/* ---------- market ---------- */

const gatewayProxy = () => {
  try {
    const route = execFileSync('ip', ['route'], { encoding: 'utf8' })
    const gw = /default via (\d+\.\d+\.\d+\.\d+)/.exec(route)?.[1]
    return gw ? `http://${gw}:7897` : undefined
  } catch { return undefined }
}

const marketCache = new Map()
const MARKET_TTL_MS = 10 * 60_000

async function fetchIndex(url) {
  const cached = marketCache.get(url)
  if (cached && Date.now() - cached.at < MARKET_TTL_MS) return cached.plugins
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30_000)
  let text
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    text = await response.text()
  } catch (directError) {
    const proxy = gatewayProxy()
    if (!proxy) throw directError
    text = await new Promise((resolve, reject) => {
      execFile('curl', ['-fsSL', '--max-time', '40', '-x', proxy, url],
        { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, timeout: 45_000 },
        (error, stdout, stderr) => error ? reject(new Error((stderr || error.message).trim())) : resolve(stdout))
    })
  } finally {
    clearTimeout(timer)
  }
  const document = JSON.parse(text)
  const plugins = Array.isArray(document?.plugins) ? document.plugins : []
  marketCache.set(url, { at: Date.now(), plugins })
  return plugins
}

const latestOf = plugin => (plugin.versions ?? [])
  .map(version => version.version)
  .filter(Boolean)
  .sort((left, right) => String(right).localeCompare(String(left), undefined, { numeric: true }))[0]

export async function searchMarket(runtime, query = '', limit = 40) {
  const catalog = readCatalog(runtime)
  const indexes = catalog.market.indexes
  const library = new Map(listDownloaded(runtime).map(item => [item.name, item]))
  const needle = String(query ?? '').trim().toLowerCase()
  const results = []
  const errors = []
  for (const url of indexes) {
    try {
      const plugins = await fetchIndex(url)
      for (const plugin of plugins) {
        const title = typeof plugin.title === 'string' ? plugin.title : (plugin.title?.zh ?? plugin.title?.en ?? plugin.name)
        const description = typeof plugin.description === 'string'
          ? plugin.description : (plugin.description?.zh ?? plugin.description?.en ?? '')
        const haystack = `${plugin.name} ${title} ${description}`.toLowerCase()
        if (needle && !haystack.includes(needle)) continue
        const latest = latestOf(plugin)
        const known = library.get(plugin.name)
        results.push({
          name: plugin.name, title, description: String(description).slice(0, 180),
          latest: latest ?? null, spec: latest ? `${plugin.name}@${latest}` : plugin.name,
          author: plugin.author ?? null, homepage: plugin.homepage ?? null,
          index: url, downloaded: Boolean(known),
          library: known ? (known.core ? 'core' : known.source === 'preset' ? 'preset' : 'store') : null,
        })
      }
    } catch (error) {
      errors.push(`${url}: ${String(error?.message ?? error).slice(0, 160)}`)
    }
  }
  results.sort((left, right) => (right.downloaded ? 1 : 0) - (left.downloaded ? 1 : 0) || left.name.localeCompare(right.name))
  return { indexes, total: results.length, results: results.slice(0, limit), errors }
}

export function setMarketIndexes(runtime, indexes) {
  const catalog = readCatalog(runtime)
  const clean = [...new Set((indexes ?? []).map(String).map(text => text.trim()).filter(Boolean))]
  catalog.market.indexes = clean.length ? clean : [DEFAULT_MARKET_INDEX]
  catalog.market.updatedAt = new Date().toISOString()
  return writeCatalog(runtime, catalog).market
}

/* ---------- providers ---------- */

const providerBlockOf = text => /- id:\s*llm-pi-ai\b[\s\S]*?(?=\n- id: |\n# |$)/.exec(text)?.[0] ?? ''

/**
 * Locates the `providers:` mapping by indentation, not by regex greed.
 * Returns the line range [start, end) that spans its entries.
 */
function providerSection(lines) {
  const start = lines.findIndex(line => /^\s*providers:\s*$/.test(line))
  if (start < 0) return null
  const indent = /^\s*/.exec(lines[start])[0].length
  let end = lines.length
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index]
    if (!line.trim()) continue
    const lineIndent = /^\s*/.exec(line)[0].length
    if (lineIndent <= indent) { end = index; break }
  }
  return { start, end, indent }
}

/** Line range of one provider inside the section, by its key line. */
function providerRange(lines, section, name) {
  const keyIndent = section.indent + 2
  const pattern = new RegExp(`^\\s{${keyIndent}}${name}:\\s*$`)
  const start = lines.findIndex((line, index) => index > section.start && index < section.end && pattern.test(line))
  if (start < 0) return null
  let end = section.end
  for (let index = start + 1; index < section.end; index++) {
    const line = lines[index]
    if (!line.trim()) continue
    if (/^\s*/.exec(line)[0].length <= keyIndent) { end = index; break }
  }
  return { start, end }
}

/** Keeps one rolling backup so a bad edit is always recoverable. */
function backupBeforeWrite(path) {
  try {
    if (existsSync(path)) writeFileSync(`${path}.bak`, readFileSync(path))
  } catch { /* best effort */ }
}

export function readProviders(runtime) {
  const path = layout(runtime).modelsFile
  if (!existsSync(path)) return { default: null, providers: [] }
  const text = readFileSync(path, 'utf8')
  const defaultProvider = /agent-default-model[\s\S]*?provider:\s*(\S+)/.exec(text)?.[1]
  const defaultModel = /agent-default-model[\s\S]*?model:\s*(\S+)/.exec(text)?.[1]
  const block = providerBlockOf(text)
  const starts = [...block.matchAll(/^ {6}([a-z0-9-]+):\s*$/gm)].map(match => ({ name: match[1], at: match.index ?? 0 }))
  const providers = starts.map((start, index) => {
    const slice = block.slice(start.at, starts[index + 1]?.at ?? block.length)
    return {
      name: start.name,
      displayName: /displayName:\s*(.+)$/m.exec(slice)?.[1]?.trim() ?? start.name,
      baseURL: /baseURL:\s*(\S+)/.exec(slice)?.[1] ?? null,
      apiKeyEnv: /apiKeyEnv:\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(slice)?.[1] ?? null,
      api: /^\s+api:\s*(\S+)/m.exec(slice)?.[1] ?? 'openai-completions',
      models: [...slice.matchAll(/^\s+- id:\s*(\S+)\s*$/gm)]
        .map(match => match[1].replace(/^["']|["']$/g, '')),
    }
  })
  return { default: defaultProvider ? { provider: defaultProvider, model: defaultModel ?? null } : null, providers }
}

function renderProvider(provider) {
  const models = (provider.models ?? []).filter(Boolean)
  const lines = [
    `      ${provider.name}:`,
    `        displayName: ${provider.displayName ?? provider.name}`,
  ]
  if (provider.apiKeyEnv) lines.push(`        apiKeyEnv: ${provider.apiKeyEnv}`)
  lines.push(`        api: ${provider.api ?? 'openai-completions'}`)
  lines.push(`        baseURL: ${provider.baseURL}`)
  if (models.length) {
    lines.push('        models:')
    for (const model of models) {
      lines.push(`          - id: ${model}`)
      lines.push(`            name: ${model}`)
      lines.push('            input:')
      lines.push('              - text')
      lines.push('              - image')
    }
  }
  return lines.join('\n')
}

/** Adds or replaces one shared provider definition (indentation-based, never regex-inserts). */
export function saveProvider(runtime, provider) {
  const path = layout(runtime).modelsFile
  const text = readFileSync(path, 'utf8')
  if (!/^\s*providers:\s*$/m.test(text)) throw new Error('models.patch.yml 里没有 providers: 段')
  if (!/^[a-z0-9-]+$/.test(provider.name ?? '')) throw new Error('provider 名只能是小写字母、数字和横线')
  if (!provider.baseURL) throw new Error('baseURL 必填')

  const lines = text.split('\n')
  const section = providerSection(lines)
  if (!section) throw new Error('找不到 providers: 段')
  const existing = readProviders(runtime).providers.find(item => item.name === provider.name)
  const rendered = renderProvider({ ...existing, ...provider }).split('\n')

  const range = providerRange(lines, section, provider.name)
  if (range) {
    let end = range.end
    if (lines[end] !== undefined && !lines[end].trim()) end++
    lines.splice(range.start, end - range.start, ...rendered, '')
  } else {
    // Append at the end of the mapping: walk back over trailing blank lines.
    let at = section.end
    while (at > section.start + 1 && !lines[at - 1].trim()) at--
    lines.splice(at, 0, ...rendered, '')
  }

  backupBeforeWrite(path)
  writeFileSync(path, lines.join('\n'))
  const after = readProviders(runtime)
  if (!after.providers.some(item => item.name === provider.name)) {
    try { writeFileSync(path, readFileSync(`${path}.bak`)) } catch { /* ignore */ }
    throw new Error('写入后校验失败，已回滚 models.patch.yml')
  }
  return after
}

export function removeProvider(runtime, name) {
  if (!/^[a-z0-9-]+$/.test(name ?? '')) throw new Error('provider 名只能是小写字母、数字和横线')
  const path = layout(runtime).modelsFile
  const current = readProviders(runtime)
  if (current.default?.provider === name) throw new Error(`${name} 是当前默认 provider，先把默认模型切走`)

  const lines = readFileSync(path, 'utf8').split('\n')
  const section = providerSection(lines)
  if (!section) throw new Error('找不到 providers: 段')
  const range = providerRange(lines, section, name)
  if (!range) throw new Error(`找不到 provider ${name}`)

  let end = range.end
  if (lines[end] !== undefined && !lines[end].trim()) end++
  lines.splice(range.start, end - range.start)

  backupBeforeWrite(path)
  writeFileSync(path, lines.join('\n'))
  return readProviders(runtime)
}

/** Keys copied out of YAML/JSON often keep a trailing comma or quotes; strip both. */
const normalizeKey = value => String(value ?? '')
  .trim()
  .replace(/^['"]+/, '')
  .replace(/['"]+$/, '')
  .replace(/[,;]+\s*$/, '')
  .trim()

/** True when env.local defines this variable with a non-empty value. */
export function envHasKey(runtime, envName) {
  if (!envName || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) return false
  const path = layout(runtime).envFile
  if (!existsSync(path)) return false
  const pattern = new RegExp(`^\\s*(?:export\\s+)?${envName}=["']?([^"\\n]*)["']?\\s*$`, 'm')
  const hit = pattern.exec(readFileSync(path, 'utf8'))
  return Boolean(hit && normalizeKey(hit[1]))
}

/** Writes a provider key into env.local (600), replacing an existing line. */
export function setProviderKey(runtime, envName, value) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName)) throw new Error('密钥变量名不合法')
  const clean = normalizeKey(value)
  if (!clean) throw new Error('密钥为空')
  const path = layout(runtime).envFile
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const line = `export ${envName}=${JSON.stringify(clean)}`
  const pattern = new RegExp(`^\\s*(?:export\\s+)?${envName}=.*$`, 'm')
  const next = pattern.test(existing)
    ? existing.replace(pattern, line)
    : existing.replace(/\s*$/, '') + '\n' + line + '\n'
  writeFileSync(path, next, { mode: 0o600 })
  return { envName }
}

/** Writes a per-profile default model override into that profile's machine overlay. */
export function writeProfileModel(runtime, profile, provider, model) {
  const path = join(layout(runtime).projects, profile, 'machine.patch.yml')
  if (!existsSync(path)) throw new Error(`machine overlay missing for ${profile}`)
  let text = readFileSync(path, 'utf8')
  const row = `- id: agent-default-model\n  config:\n    provider: ${provider}\n    model: ${model}`
  if (/- id:\s*agent-default-model/.test(text)) {
    text = text.replace(/- id:\s*agent-default-model[\s\S]*?(?=\n- id: |\n# |$)/, row)
  } else {
    text = text.trimEnd() + '\n' + row + '\n'
  }
  writeFileSync(path, text)
  return { provider, model }
}

/** Removes any per-profile model override so the profile inherits the shared default. */
export function clearProfileModel(runtime, profile) {
  const path = join(layout(runtime).projects, profile, 'machine.patch.yml')
  if (!existsSync(path)) throw new Error(`machine overlay missing for ${profile}`)
  let text = readFileSync(path, 'utf8')
  if (/- id:\s*agent-default-model/.test(text)) {
    text = text.replace(/\n?- id:\s*agent-default-model[\s\S]*?(?=\n- id: |\n# |$)/, '')
    writeFileSync(path, text.trimEnd() + '\n')
  }
  return null
}
