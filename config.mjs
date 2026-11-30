/**
 * Layout resolution for the manager's single root.
 *
 *   <root>/
 *     config/    config.json, env.local, models.patch.yml
 *     dsh-home/  DSH_HOME (profiles, credentials, plugin state)
 *     data/      projects/<profile>, plugin-store, plugins
 *     toolchain/ node, dsh, gh, lark        (reinstallable)
 *     cache/ web/ state/ logs/ bin/ _archive/
 *
 * DSH_HOME is deliberately fixed to <root>/dsh-home and never inherited from
 * $DSH_HOME: a global setting for someone else's DSH must not be adopted silently.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export const ROOT_DIR_NAME = '.dsh-super-agent-manager'
export const CONFIG_VERSION = 1

/** Default root: --root, then $DSH_SAM_ROOT, then ~/.dsh-super-agent-manager */
export function resolveRoot(explicit) {
  const candidates = [explicit, process.env.DSH_SAM_ROOT, join(homedir(), ROOT_DIR_NAME)]
  const found = candidates.find(value => typeof value === 'string' && value.trim())
  return resolve(expandHome(found))
}

export function expandHome(value) {
  if (value === '~') return homedir()
  if (value.startsWith('~/')) return join(homedir(), value.slice(2))
  return value
}

/** Every path the app cares about, derived from the root plus the config file. */
export function layout(root) {
  const configDir = join(root, 'config')
  const configFile = join(configDir, 'config.json')
  return {
    root,
    configDir,
    configFile,
    envFile: join(configDir, 'env.local'),
    modelsFile: join(configDir, 'models.patch.yml'),
    dshHome: resolveDshHome(root, configFile),
    dataDir: join(root, 'data'),
    projects: join(root, 'data', 'projects'),
    pluginStore: join(root, 'data', 'plugin-store'),
    localPlugins: join(root, 'data', 'plugins'),
    toolchain: join(root, 'toolchain'),
    node: join(root, 'toolchain', 'node'),
    dsh: join(root, 'toolchain', 'dsh'),
    gh: join(root, 'toolchain', 'gh'),
    lark: join(root, 'toolchain', 'lark'),
    cache: join(root, 'cache'),
    web: join(root, 'web'),
    state: join(root, 'state'),
    logs: join(root, 'logs'),
    bin: join(root, 'bin'),
    archive: join(root, '_archive', 'removed-profiles'),
    tokenFile: join(root, 'state', 'token'),
    catalogFile: join(root, 'state', 'catalog.json'),
  }
}

export function defaultConfig() {
  return {
    version: CONFIG_VERSION,
    port: 3090,
    dshHome: null,
    toolchain: { node: null, dsh: null, pnpm: null, gh: null },
    market: { indexes: ['https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json'] },
    managedProfiles: [],
    createdAt: new Date().toISOString(),
  }
}

export function readConfig(root) {
  const file = join(root, 'config', 'config.json')
  if (!existsSync(file)) return defaultConfig()
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return { ...defaultConfig(), ...parsed }
  } catch {
    return defaultConfig()
  }
}

export function writeConfig(root, config) {
  const file = join(root, 'config', 'config.json')
  writeFileSync(file, JSON.stringify({ ...config, version: CONFIG_VERSION }, null, 2) + '\n')
  return file
}

/** DSH_HOME: explicit config override wins, otherwise <root>/dsh-home. */
function resolveDshHome(root, configFile) {
  try {
    const parsed = JSON.parse(readFileSync(configFile, 'utf8'))
    if (typeof parsed?.dshHome === 'string' && parsed.dshHome.trim()) return resolve(expandHome(parsed.dshHome))
  } catch { /* no config yet */ }
  return join(root, 'dsh-home')
}

/** True when the root looks initialised (toolchain + config present). */
export function isInitialised(root) {
  const paths = layout(root)
  return existsSync(paths.configFile) && existsSync(join(paths.node, 'bin', 'node'))
}

export { dirname }
