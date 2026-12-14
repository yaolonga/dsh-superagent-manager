import type {
  LocalAgentCapabilities,
  LocalAgentConfigInput,
  LocalAgentConfigPreview,
  LocalAgentId,
  LocalAgentProbeOutcome,
  ProviderConfig,
} from '../../../shared/types.js'
import type { RootLayout } from '../../infra/config.js'
import type { RtExecResult } from '../../infra/runtime.js'

export interface LocalAgentProbeOptions {
  checkUpdate?: boolean
  explicitConfigHome?: string | null
  /** 仅用于测试或显式补充非 PATH 候选目录；生产环境自动扫描常见安装位置。 */
  extraSystemCandidates?: string[]
}

export interface LocalAgentSavedConfig {
  authMode: 'login' | 'provider'
  providerName: string | null
  model: string | null
  catalogModels?: string[] | null
  updatedAt: string | null
}

export interface LocalAgentRuntimeDeps {
  paths: Pick<
    RootLayout,
    | 'root'
    | 'configDir'
    | 'configFile'
    | 'toolchain'
    | 'node'
    | 'codex'
    | 'claudeCode'
    | 'agentsDir'
    | 'agentsEnvFile'
    | 'cache'
    | 'bin'
  >
  runtimeHome: string
  usesWsl: boolean
  run: (
    cmd: string,
    args: string[],
    timeout?: number,
    extraEnv?: Record<string, string | undefined>,
    cwd?: string,
    maxBuffer?: number,
  ) => Promise<RtExecResult>
  exists: (path: string) => boolean
  readJson: <T = any>(path: string) => T | undefined
  readText?: (path: string) => string
  writeText: (path: string, content: string, mode?: number) => void
  chmod?: (path: string, mode: number) => void
  mkdir: (path: string) => void
  moveDir: (from: string, to: string) => Promise<void>
  removeTree: (path: string) => Promise<void>
  listDirNames: (path: string) => string[]
  proxyEnv: () => Record<string, string>
  listProviders?: () => ProviderConfig[]
  readProviderSecret?: (envName: string) => string | null
}

/** 面向多智能体可扩展的运行时策略接口：每个本机智能体实现独立策略，由 Registry 与通用 UI 驱动。 */
export interface LocalAgentStrategy {
  readonly id: LocalAgentId
  readonly name: string
  readonly description: string
  readonly npmPackage: string
  readonly capabilities: LocalAgentCapabilities
  readonly injectedEnvKeys: readonly string[]
  probe: (options?: LocalAgentProbeOptions) => Promise<LocalAgentProbeOutcome>
  install: (options?: { checkUpdate?: boolean }) => Promise<LocalAgentProbeOutcome>
  upgrade: (options?: { checkUpdate?: boolean }) => Promise<LocalAgentProbeOutcome>
  uninstall: () => Promise<LocalAgentProbeOutcome>
  configure?: (input: LocalAgentConfigInput) => Promise<LocalAgentProbeOutcome>
  preview?: (input: LocalAgentConfigInput) => Promise<LocalAgentConfigPreview>
  restore?: (backupId: string) => Promise<LocalAgentProbeOutcome>
  syncFromProviders?: () => Promise<boolean>
  resolveInjectedEnv: (
    outcome: LocalAgentProbeOutcome,
    profileOverrides?: string | Record<string, string | null | undefined> | null,
  ) => Record<string, string>
}

export type LocalAgentAdapter = LocalAgentStrategy
