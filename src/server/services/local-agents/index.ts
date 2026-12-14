import type {
  LocalAgentActionResult,
  LocalAgentConfigInput,
  LocalAgentConfigPreview,
  LocalAgentId,
  LocalAgentProbeOutcome,
  LocalAgentsResponse,
} from '../../../shared/types.js'
import { listDir, management, readOverlay, readProject } from '../../infra/dsh-client.js'
import { PATHS, PROFILES, RUNTIME, isPortListening, proxyEnv, run } from '../../infra/exec.js'
import {
  RUNTIME_HOME,
  USES_WSL,
  rtChmod,
  rtExists,
  rtListDir,
  rtMkdir,
  rtReadJson,
  rtReadText,
  rtRemoveTree,
  rtWriteText,
} from '../../infra/runtime.js'
import { envHasKey, readProviderKey, readProviders } from '../catalog.js'
import { CLAUDE_ENV_HOME, createClaudeCodeAgentAdapter } from './claude-code.js'
import { CODEX_ENV_HOME, createCodexAgentAdapter } from './codex.js'
import { buildActionMessage, createAgentRuntimeRegistry } from './registry.js'
import type { LocalAgentRuntimeDeps } from './types.js'

function createDefaultRuntimeDeps(): LocalAgentRuntimeDeps {
  return {
    paths: PATHS,
    runtimeHome: RUNTIME_HOME,
    usesWsl: USES_WSL,
    run,
    exists: rtExists,
    readJson: rtReadJson,
    readText: rtReadText,
    writeText: rtWriteText,
    chmod: rtChmod,
    mkdir: rtMkdir,
    moveDir: async (from, to) => {
      const res = await run('mv', ['--', from, to], 15_000)
      if (!res.ok) {
        throw new Error(`移动目录失败（${from} -> ${to}）：${res.stderr || res.stdout || res.code}`)
      }
    },
    removeTree: rtRemoveTree,
    listDirNames: (dir) =>
      rtListDir(dir)
        .filter((e) => e.isDirectory())
        .map((e) => e.name),
    proxyEnv,
    listProviders: () =>
      readProviders(RUNTIME).providers.map((provider) => ({
        ...provider,
        keyConfigured: envHasKey(RUNTIME, provider.apiKeyEnv),
      })),
    readProviderSecret: (envName) => readProviderKey(RUNTIME, envName),
  }
}

let defaultRegistry: ReturnType<typeof createAgentRuntimeRegistry> | undefined

export function getAgentRuntimeRegistry() {
  if (!defaultRegistry) {
    const deps = createDefaultRuntimeDeps()
    defaultRegistry = createAgentRuntimeRegistry(deps, [
      createCodexAgentAdapter(deps),
      createClaudeCodeAgentAdapter(deps),
    ])
  }
  return defaultRegistry
}

export async function listLocalAgents(options?: { checkUpdates?: boolean }): Promise<LocalAgentsResponse> {
  return getAgentRuntimeRegistry().list({ checkUpdate: Boolean(options?.checkUpdates) })
}

export async function probeLocalAgent(
  id: LocalAgentId | string,
  options?: { checkUpdate?: boolean; restartIdle?: boolean },
): Promise<LocalAgentProbeOutcome> {
  return getAgentRuntimeRegistry().get(id, { checkUpdate: Boolean(options?.checkUpdate) })
}

export async function syncLocalAgentsFromProviders(): Promise<{ changed: boolean }> {
  return getAgentRuntimeRegistry().syncFromProviders()
}

export async function previewLocalAgentConfig(
  id: LocalAgentId | string,
  input: LocalAgentConfigInput,
): Promise<LocalAgentConfigPreview> {
  return getAgentRuntimeRegistry().preview(id, input)
}

export async function resolveProfileAgentRuntimeEnv(profileName: string): Promise<Record<string, string>> {
  const project = readProject(profileName)
  const overrides: Record<string, string> = {}
  const codexHome =
    typeof project.codexHome === 'string' && project.codexHome.trim() ? project.codexHome.trim() : ''
  if (codexHome) {
    overrides[CODEX_ENV_HOME] = codexHome
  }
  const claudeHome =
    typeof project.claudeHome === 'string' && project.claudeHome.trim() ? project.claudeHome.trim() : ''
  if (claudeHome) {
    overrides[CLAUDE_ENV_HOME] = claudeHome
  }
  return getAgentRuntimeRegistry().resolveProfileEnv(Object.keys(overrides).length ? overrides : null, {
    syncFile: true,
  })
}

export interface RestartProfilesDeps {
  restartProfile: (
    name: string,
  ) => Promise<{ ok: boolean; error?: string; skipped?: boolean; output?: string }>
}

async function restartAffectedRunningProfiles(deps?: RestartProfilesDeps): Promise<{
  restartedProfiles: string[]
  skippedProfiles: Array<{ name: string; reason: string }>
  pendingRestartProfiles: string[]
}> {
  const restartedProfiles: string[] = []
  const skippedProfiles: Array<{ name: string; reason: string }> = []
  const pendingRestartProfiles: string[] = []

  const names = listDir(PROFILES)
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

  for (const name of names) {
    const overlay = readOverlay(name)
    if (!overlay.port || !isPortListening(overlay.port)) continue

    if (!deps) {
      pendingRestartProfiles.push(name)
      skippedProfiles.push({ name, reason: '未触发自动重启' })
      continue
    }

    const client = await management(overlay.port).catch(() => undefined)
    if (!client) {
      pendingRestartProfiles.push(name)
      skippedProfiles.push({ name, reason: '管理 API 暂不可用，请手动重启' })
      continue
    }
    const state = await client.get('state').catch(() => undefined)
    const running = state?.load?.running
    if (typeof running !== 'number') {
      pendingRestartProfiles.push(name)
      skippedProfiles.push({ name, reason: '无法确认运行中任务数，请手动重启' })
      continue
    }
    if (running > 0) {
      pendingRestartProfiles.push(name)
      skippedProfiles.push({ name, reason: `当前有 ${running} 个任务正在执行，请任务完成后重启` })
      continue
    }

    try {
      const res = await deps.restartProfile(name)
      if (res.ok && !res.skipped) {
        restartedProfiles.push(name)
      } else {
        pendingRestartProfiles.push(name)
        skippedProfiles.push({
          name,
          reason: res.error || (res.skipped ? res.output : '') || '重启失败，请手动重启',
        })
      }
    } catch (error: any) {
      pendingRestartProfiles.push(name)
      skippedProfiles.push({ name, reason: String(error?.message ?? error) })
    }
  }

  return { restartedProfiles, skippedProfiles, pendingRestartProfiles }
}

export async function runLocalAgentAction(
  action: 'probe' | 'install' | 'upgrade' | 'uninstall' | 'configure' | 'restore',
  id: LocalAgentId | string,
  options?: {
    checkUpdate?: boolean
    restartIdle?: boolean
    restartDeps?: RestartProfilesDeps
    configInput?: LocalAgentConfigInput
    backupId?: string
  },
): Promise<LocalAgentActionResult> {
  const registry = getAgentRuntimeRegistry()
  const prevAgentsEnv = rtExists(PATHS.agentsEnvFile) ? rtReadText(PATHS.agentsEnvFile) : ''
  let agent: LocalAgentProbeOutcome
  if (action === 'probe') {
    agent = await registry.get(id, { checkUpdate: Boolean(options?.checkUpdate) })
  } else if (action === 'install') {
    agent = await registry.install(id, { checkUpdate: options?.checkUpdate !== false })
  } else if (action === 'upgrade') {
    agent = await registry.upgrade(id, { checkUpdate: options?.checkUpdate !== false })
  } else if (action === 'configure') {
    if (!options?.configInput) {
      throw new Error('缺少智能体配置参数')
    }
    agent = await registry.configure(id, options.configInput)
  } else if (action === 'restore') {
    if (!options?.backupId) {
      throw new Error('缺少要还原的备份标识')
    }
    agent = await registry.restore(id, options.backupId)
  } else {
    agent = await registry.uninstall(id)
  }

  const nextAgentsEnv = rtExists(PATHS.agentsEnvFile) ? rtReadText(PATHS.agentsEnvFile) : ''
  const shouldReload =
    action === 'upgrade' || action === 'configure' || action === 'restore' || prevAgentsEnv !== nextAgentsEnv
  const restartSummary = !shouldReload
    ? { restartedProfiles: [], skippedProfiles: [], pendingRestartProfiles: [] }
    : options?.restartIdle === false
      ? await restartAffectedRunningProfiles(undefined)
      : await restartAffectedRunningProfiles(options?.restartDeps)

  return {
    ok: true,
    action,
    agent,
    ...restartSummary,
    message: buildActionMessage(
      action,
      agent,
      restartSummary.restartedProfiles,
      restartSummary.pendingRestartProfiles,
    ),
  }
}
