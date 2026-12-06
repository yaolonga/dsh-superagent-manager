import type { ReleaseWorkflow } from './release-workflow.js'
export type { ReleaseWorkflow } from './release-workflow.js'

/** Shared API types between the Node control-plane server and the React web UI. */

export interface ProfileHealth {
  state: string
  detail?: string
  setup?: string | null
  github?: string | null
  feishu?: string | null
  dingtalk?: string | null
  paused?: boolean
  master?: string | null
  running?: number
  errors?: string[]
}

export interface ProfileModel {
  provider: string
  model: string
}

export interface ProfileSummary {
  name: string
  alias: string | null
  orphan: boolean
  port?: number
  panelUrl: string | null
  directPanelUrl?: string | null
  feishu: boolean
  dingtalk: boolean
  repo: string | null
  branch: string | null
  allow: string | null
  baseClone: string | null
  model: ProfileModel | null
  /** Shared providers synced to this profile; null means all of them. */
  providers: string[] | null
  plugins: number
  bundles: number
  health: ProfileHealth
}

export interface SharedModelsInfo {
  provider: string | null
  model: string | null
  providers: string[]
}

export interface OverviewResponse {
  runtime: string
  port: number
  panelProxyEnabled?: boolean
  bindHosts?: string[]
  models: SharedModelsInfo
  profiles: ProfileSummary[]
}

export interface ProviderConfig {
  name: string
  displayName: string
  baseURL: string | null
  apiKeyEnv: string | null
  api: string
  models: string[]
  keyConfigured?: boolean
}

export interface ProvidersState {
  default: { provider: string; model: string | null } | null
  providers: ProviderConfig[]
}

export interface DownloadedPlugin {
  name: string
  version: string
  spec: string
  title: string
  source: string
  note: string
  core: boolean
  present: boolean
}

export interface CatalogResponse {
  catalog: {
    version: number
    downloaded: DownloadedPlugin[]
    market: { indexes: string[]; updatedAt?: string }
    updatedAt: string | null
  }
  downloaded: DownloadedPlugin[]
  providers: ProvidersState
  catalogPath: string
  storePath: string
  defaultIndex: string
}

export interface MarketItem {
  name: string
  title: string
  description: string
  latest: string | null
  spec: string
  author: string | null
  homepage: string | null
  index: string
  downloaded: boolean
  library: 'core' | 'preset' | 'store' | null
}

export interface MarketResponse {
  indexes: string[]
  total: number
  results: MarketItem[]
  errors: string[]
}

export interface ScopeConflict {
  kind: 'repo' | 'clone' | 'feishu-chat' | 'port' | 'feishu-broad' | 'dingtalk-chat' | 'dingtalk-broad'
  value: string | number
  profiles: string[]
}

export interface CheckItem {
  id: string
  title: string
  status: 'ok' | 'warn' | 'fail'
  detail: string
  hint?: string
}

export interface DoctorResponse {
  checkedAt: string
  summary: { ok: number; warn: number; fail: number }
  checks: CheckItem[]
}

export interface IdentityResponse {
  github: {
    loggedIn: boolean
    login: string | null
    detail: string
  }
  feishu: {
    configured: boolean
    appId: string | null
    botReady: boolean
    strictMode: string | null
    detail: string
  }
  dingtalk: {
    configured: boolean
    clientId: string | null
  }
}

export interface DeviceFlowState {
  id?: string
  status: 'starting' | 'pending' | 'done' | 'error' | 'unknown'
  code?: string | null
  url?: string | null
  qr?: string
  output?: string
  detail?: string
}

export interface FeishuChat {
  chatId: string
  name: string
  members: number | null
}

export interface FeishuChatsResponse {
  ok: boolean
  chats: FeishuChat[]
  error?: string
  code?: number | null
  next?: string | null
}

export interface FeishuProbeResponse {
  ok: boolean
  botOk: boolean
  historyOk: boolean | null
  appId?: string | null
  chats?: number
  code?: number | null
  error?: string
  hint?: string
  note?: string
  requiredScopes?: { scope: string; why: string }[]
  requiredEvents?: string[]
}

export interface PlatformInfoResponse {
  inWsl: boolean
  distro: string | null
  platform: string
  runtime: string
  steps: { id: string; title: string; done: boolean; hint: string }[]
  binaries: { bin: string; ok: boolean }[]
  checks: { id: string; label: string; value: string; ok: boolean }[]
}

export interface CreateJobStep {
  key: string
  title: string
  status: 'pending' | 'active' | 'done' | 'failed'
}

export interface CreateJobState {
  id?: string
  name?: string
  status: 'running' | 'done' | 'failed' | 'unknown'
  steps?: CreateJobStep[]
  log?: string
  error?: string | null
  result?: unknown
  startedAt?: string
  finishedAt?: string | null
}

export interface ProfileDetailResponse {
  name: string
  alias: string | null
  port?: number
  feishu: boolean
  dingtalk: boolean
  panelUrl: string | null
  directPanelUrl?: string | null
  repo: string | null
  branch: string | null
  allow: string | null
  clone: string | null
  model: ProfileModel | null
  dependencies: Record<string, string>
  bundles: string[]
  state: any
  settings: any
  sources: any
  error: string | null
}

export interface ProfileSourceResponse {
  sources: { id: string; enabled: boolean; revision: number }[]
  project: {
    alias?: string | null
    repo?: string
    branch?: string
    allow?: string
    clone?: string
    model?: ProfileModel | null
    providers?: string[] | null
    feishu?: {
      chatId?: string | null
      name?: string
      listen?: string
      syncChat?: string | null
      otherChats?: string
    } | null
    dingtalk?: {
      chatId?: string | null
      name?: string
      listen?: string
      directMessages?: boolean
      otherChats?: string
    } | null
  }
  reachable: boolean
}

export interface ProfileLogsResponse {
  file: string | null
  files: string[]
  tail: string
}

export interface RestartSummary {
  restarted?: string[]
  skipped?: { name: string; reason: string }[]
}

export interface GitHubReleaseInfo {
  tag: string
  name: string
  url: string
  publishedAt: string | null
  body: string
  prerelease?: boolean
}

export interface UpdateTargetState {
  repo: string | null
  currentVersion: string
  currentCommit?: string | null
  currentTag?: string | null
  latest: GitHubReleaseInfo | null
  releases: GitHubReleaseInfo[]
  hasUpdate: boolean
  error: string | null
}

export interface SuperagentUpdateState extends UpdateTargetState {
  branch?: string | null
  remoteCommit?: string | null
  hasBranchUpdate?: boolean
  dshVersion: string | null
  enginesDsh: string | null
  previousCommit: string | null
  previousTag: string | null
  updatedAt: string | null
}

export interface PluginUpdateCheckResponse {
  name: string
  current: string
  latest: string | null
  hasUpdate: boolean
  error?: string | null
}

export interface PluginUpdateApplyResponse {
  ok: boolean
  name: string
  from: string
  to: string
  runningProfiles: string[]
}

export interface UpdatesResponse {
  checkedAt: string
  manager: UpdateTargetState
  superagent: SuperagentUpdateState
}

export interface SuperagentApplyResult {
  ok: boolean
  from: string
  to: string
  tag: string
  installed: boolean
  built: boolean
  needRestart: boolean
  runningProfiles: string[]
  error?: string
}

export interface BootstrapJobState {
  id: string
  status: 'running' | 'done' | 'failed'
  withLark: boolean
  startedAt: string
  endedAt: string | null
  exitCode: number | string | null
  log: string
}

export interface ProxyConfigResponse {
  url: string
  noProxy: string
  effective: string | null
  source: 'config' | 'env' | 'wsl-gateway' | 'none'
}

export interface ProxyTestResponse {
  ok: boolean
  status: string
  latencyMs: number
  proxy: string | null
  detail: string
}

export type ExecutorKind = 'dsh' | 'codex' | 'claude-code'

export type EnvFieldType = 'text' | 'secret' | 'number' | 'boolean'

export interface SkillEnvField {
  key: string
  label: string
  type: EnvFieldType
  placeholder?: string
  required?: boolean
  defaultValue?: string
}

export interface SkillMetaJson {
  id: string
  name: string
  description: string
  env?: SkillEnvField[]
}

export interface SkillSummary {
  id: string
  name: string
  description: string
  env: SkillEnvField[]
  hasScripts: boolean
  hasReferences: boolean
  hasAssets: boolean
  fileCount: number
  usedBy: string[]
  updatedAt: string
}

export interface SkillFileEntry {
  path: string
  size: number
  executable: boolean
  isText: boolean
}

export interface SkillDetail extends SkillSummary {
  skillMd: string
  skillJsonRaw: string | null
  files: SkillFileEntry[]
  dirs: string[]
}

export interface SkillUploadConflict {
  conflict: true
  reason: 'id-exists' | 'name-exists'
  existingId: string
  existingName: string
  suggestedRenameId: string
  usedBy: string[]
  message: string
}

export interface SkillBindingConflict {
  skillId: string
  scope: 'repo' | 'global'
  location: string
  detail: string
}

export interface WorkflowTemplate {
  id: string
  name: string
  description: string
  builtin?: boolean
  releaseWorkflow?: ReleaseWorkflow
  workflow: {
    baseBranch: string
    branchPrefix: string
    linkNodeModules: boolean
  }
  executorDefaults: {
    reviewGate: boolean
  }
  promptOverrides: {
    delivery?: string
  }
  skills: string[]
  mcps?: string[]
}

export interface ProfileSharedVar {
  key: string
  label?: string
  type: EnvFieldType
  value?: string
  hasSecret?: boolean
  clearSecret?: boolean
}

export interface ProfileSkillEnvState {
  values: Record<string, Record<string, string>>
  configuredSecrets: Record<string, string[]>
}

export interface ProfileSkillsResponse {
  templateId: string | null
  executorType: ExecutorKind
  skills: string[]
  skillEnv: ProfileSkillEnvState
  skillEnvRefs: Record<string, Record<string, string>>
  sharedEnv: ProfileSharedVar[]
  availableSkills: SkillSummary[]
  conflicts: SkillBindingConflict[]
}

export type McpTransportKind = 'stdio' | 'streamable-http'

export interface McpServerDefinition {
  id: string
  name: string
  serverName: string
  description: string
  transport: McpTransportKind
  command?: string
  args?: string[]
  cwd?: string
  envTemplate?: Record<string, string>
  url?: string
  headersTemplate?: Record<string, string>
  toolCallTimeoutMs?: number
  failOnStartupError?: boolean
  env: SkillEnvField[]
}

export interface McpSummary extends McpServerDefinition {
  usedBy: string[]
  updatedAt: string
}

export type ProfileMcpEnvState = ProfileSkillEnvState

export interface ProfileMcpsResponse {
  mcps: string[]
  mcpEnv: ProfileMcpEnvState
  mcpEnvRefs: Record<string, Record<string, string>>
  sharedEnv: ProfileSharedVar[]
  availableMcps: McpSummary[]
  executorType: ExecutorKind
}

export interface McpDiscoveredTool {
  name: string
  prefixedName: string
  description?: string
  inputSchema?: Record<string, unknown>
}

export interface McpTestResult {
  ok: boolean
  transport: McpTransportKind
  serverName: string
  durationMs: number
  serverInfo?: {
    name?: string
    version?: string
    protocolVersion?: string
  }
  instructions?: string
  tools: McpDiscoveredTool[]
  missingVars?: string[]
  stderr?: string
  error?: string
}
