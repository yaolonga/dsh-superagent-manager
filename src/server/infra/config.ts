import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const ROOT_DIR_NAME = '.dsh-super-agent-manager'
export const CONFIG_VERSION = 1

export interface RootLayout {
  root: string
  configDir: string
  configFile: string
  envFile: string
  modelsFile: string
  dshHome: string
  dataDir: string
  projects: string
  pluginStore: string
  localPlugins: string
  toolchain: string
  node: string
  dsh: string
  gh: string
  lark: string
  cache: string
  web: string
  state: string
  logs: string
  bin: string
  archive: string
  tokenFile: string
  catalogFile: string
}

export interface ManagerConfig {
  version: number
  port: number
  dshHome: string | null
  toolchain: { node: string | null; dsh: string | null; pnpm: string | null; gh: string | null }
  market: { indexes: string[] }
  managedProfiles: string[]
  createdAt: string
}

export function expandHome(value: string): string {
  if (value === '~') return homedir()
  if (value.startsWith('~/')) return join(homedir(), value.slice(2))
  return value
}

/** Default root: --root, then $DSH_SAM_ROOT, then ~/.dsh-super-agent-manager */
export function resolveRoot(explicit?: string): string {
  const candidates = [explicit, process.env.DSH_SAM_ROOT, join(homedir(), ROOT_DIR_NAME)]
  const found = candidates.find(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  )
  return resolve(expandHome(found ?? join(homedir(), ROOT_DIR_NAME)))
}

function resolveDshHome(root: string, configFile: string): string {
  try {
    const parsed = JSON.parse(readFileSync(configFile, 'utf8'))
    if (typeof parsed?.dshHome === 'string' && parsed.dshHome.trim()) {
      return resolve(expandHome(parsed.dshHome))
    }
  } catch {
    /* no config yet */
  }
  return join(root, 'dsh-home')
}

export function layout(root: string): RootLayout {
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

export function defaultConfig(): ManagerConfig {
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

export function readConfig(root: string): ManagerConfig {
  const file = join(root, 'config', 'config.json')
  if (!existsSync(file)) return defaultConfig()
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return { ...defaultConfig(), ...parsed }
  } catch {
    return defaultConfig()
  }
}

export function writeConfig(root: string, config: Partial<ManagerConfig>): string {
  const file = join(root, 'config', 'config.json')
  writeFileSync(file, `${JSON.stringify({ ...config, version: CONFIG_VERSION }, null, 2)}\n`)
  return file
}

export function isInitialised(root: string): boolean {
  const paths = layout(root)
  return existsSync(paths.configFile) && existsSync(join(paths.node, 'bin', 'node'))
}
