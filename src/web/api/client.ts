import type {
  BootstrapJobState,
  CatalogResponse,
  CreateJobState,
  DeviceFlowState,
  DoctorResponse,
  FeishuChatsResponse,
  FeishuProbeResponse,
  IdentityResponse,
  MarketResponse,
  OverviewResponse,
  PlatformInfoResponse,
  PluginUpdateApplyResponse,
  PluginUpdateCheckResponse,
  ProfileDetailResponse,
  ProfileLogsResponse,
  ProfileSourceResponse,
  ProxyConfigResponse,
  ProxyTestResponse,
  RestartSummary,
  ScopeConflict,
  SuperagentApplyResult,
  UpdatesResponse,
} from '@shared/types'

export async function api<T = any>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    headers: { 'content-type': 'application/json', ...(options?.headers ?? {}) },
    ...options,
  })
  const body = await response.json().catch(() => ({ error: `HTTP ${response.status}` }))
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
  return body as T
}

export const client = {
  overview: () => api<OverviewResponse>('/api/overview'),
  setPanelProxy: (enabled: boolean) =>
    api<{ ok: boolean; enabled: boolean }>('/api/panel-proxy', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),
  catalog: () => api<CatalogResponse>('/api/catalog'),
  conflicts: () => api<{ conflicts: ScopeConflict[] }>('/api/conflicts'),
  doctor: () => api<DoctorResponse>('/api/doctor'),
  platform: () => api<PlatformInfoResponse>('/api/platform'),
  identity: (fresh = false) => api<IdentityResponse>(`/api/identity${fresh ? '?fresh=1' : ''}`),
  market: (q = '', limit = 40) =>
    api<MarketResponse>(`/api/market?q=${encodeURIComponent(q)}&limit=${limit}`),
  feishuChats: () => api<FeishuChatsResponse>('/api/feishu/chats'),
  feishuProbe: () => api<FeishuProbeResponse>('/api/feishu/probe'),

  saveGithubToken: (token: string) =>
    api<{ ok: boolean; detail: string }>('/api/identity/github', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  checkGithubRepo: (repo: string) =>
    api<{ ok: boolean; push: boolean; repo: string; detail: string }>('/api/github/check-repo', {
      method: 'POST',
      body: JSON.stringify({ repo }),
    }),
  startGithubDevice: () => api<DeviceFlowState>('/api/identity/github/device', { method: 'POST' }),
  githubDeviceStatus: (id: string) => api<DeviceFlowState>(`/api/identity/github/device/${id}`),
  cancelGithubDevice: (id: string) => api(`/api/identity/github/device/${id}`, { method: 'DELETE' }),

  saveFeishuApp: (appId: string, appSecret: string) =>
    api<{ ok: boolean; detail: string }>('/api/identity/feishu', {
      method: 'POST',
      body: JSON.stringify({ appId, appSecret }),
    }),
  saveDingtalkApp: (clientId: string, clientSecret: string) =>
    api<{ saved: boolean; clientId: string }>('/api/identity/dingtalk', {
      method: 'POST',
      body: JSON.stringify({ clientId, clientSecret }),
    }),
  startFeishuDevice: () => api<DeviceFlowState>('/api/identity/feishu/device', { method: 'POST' }),
  feishuDeviceStatus: (id: string) => api<DeviceFlowState>(`/api/identity/feishu/device/${id}`),
  cancelFeishuDevice: (id: string) => api(`/api/identity/feishu/device/${id}`, { method: 'DELETE' }),

  validatePlugins: (specs: string[]) =>
    api<{ checks: any[] }>('/api/plugin/validate', { method: 'POST', body: JSON.stringify({ specs }) }),
  downloadPlugins: (specs: string[], source = 'manual') =>
    api<any>('/api/plugin/download', { method: 'POST', body: JSON.stringify({ specs, source }) }),
  checkPluginUpdate: (name: string) =>
    api<PluginUpdateCheckResponse>('/api/plugin/check-update', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  updatePlugin: (name: string, version?: string) =>
    api<PluginUpdateApplyResponse>('/api/plugin/update', {
      method: 'POST',
      body: JSON.stringify({ name, version }),
    }),
  removePlugin: (name: string) =>
    api('/api/plugin/remove', { method: 'POST', body: JSON.stringify({ name }) }),
  setMarketIndexes: (indexes: string[]) =>
    api('/api/catalog/market', { method: 'POST', body: JSON.stringify({ indexes }) }),

  saveDefaultModel: (provider: string, model: string) =>
    api<{ saved: boolean; provider: string; model: string } & RestartSummary>('/api/models', {
      method: 'POST',
      body: JSON.stringify({ provider, model }),
    }),
  /** `providers`: shared providers to sync to `profile`; null syncs all; omit to keep the current choice. */
  syncModels: (profile?: string, providers?: string[] | null) =>
    api<RestartSummary & { providers?: string[] | null }>('/api/models/sync', {
      method: 'POST',
      body: JSON.stringify(profile ? (providers === undefined ? { profile } : { profile, providers }) : {}),
    }),
  saveProvider: (provider: any, key: string) =>
    api<any & RestartSummary>('/api/provider', { method: 'POST', body: JSON.stringify({ provider, key }) }),
  removeProvider: (name: string) =>
    api<any & RestartSummary>('/api/provider/remove', { method: 'POST', body: JSON.stringify({ name }) }),
  fetchProviderModels: (payload: { baseURL: string; apiKeyEnv: string; key: string; api: string }) =>
    api<{ models: string[]; errors: string[]; keySource: string }>('/api/provider/models', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  startCreateProfile: (payload: any) =>
    api<{ id: string }>('/api/profile/jobs', { method: 'POST', body: JSON.stringify(payload) }),
  readCreateJob: (id: string) => api<CreateJobState>(`/api/profile/jobs/${id}`),
  profileDetail: (name: string) =>
    api<ProfileDetailResponse>(`/api/profile/${encodeURIComponent(name)}/detail`),
  profileDoctor: (name: string) => api<DoctorResponse>(`/api/profile/${encodeURIComponent(name)}/doctor`),
  profileSource: (name: string) =>
    api<ProfileSourceResponse>(`/api/profile/${encodeURIComponent(name)}/source`),
  saveProfileSource: (name: string, payload: any) =>
    api<any>(`/api/profile/${encodeURIComponent(name)}/source`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveFeishuSync: (name: string, syncChat: string) =>
    api<any>(`/api/profile/${encodeURIComponent(name)}/feishu-sync`, {
      method: 'POST',
      body: JSON.stringify({ syncChat }),
    }),
  profileService: (name: string, action: 'start' | 'stop' | 'restart' | 'status') =>
    api<{ ok: boolean; error?: string; output?: string; state?: string }>(
      `/api/profile/${encodeURIComponent(name)}/service`,
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      },
    ),
  syncProfilePlugins: (name: string) =>
    api<{ ok: boolean; specs?: string[]; output?: string }>(
      `/api/profile/${encodeURIComponent(name)}/plugins`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),
  removeProfile: (name: string, confirm: string) =>
    api<{ archived: string }>(`/api/profile/${encodeURIComponent(name)}/remove`, {
      method: 'POST',
      body: JSON.stringify({ confirm }),
    }),
  saveProfileModel: (name: string, provider: string, model: string) =>
    api(`/api/profile/${encodeURIComponent(name)}/model`, {
      method: 'POST',
      body: JSON.stringify({ provider, model }),
    }),
  saveProfileAlias: (name: string, alias: string) =>
    api(`/api/profile/${encodeURIComponent(name)}/alias`, {
      method: 'POST',
      body: JSON.stringify({ alias }),
    }),
  profileLogs: (name: string, file?: string) =>
    api<ProfileLogsResponse>(
      `/api/profile/${encodeURIComponent(name)}/logs${file ? `?file=${encodeURIComponent(file)}` : ''}`,
    ),
  pruneArchive: (days = 7) =>
    api<{ removed: number; kept: number; days: number }>('/api/archive/prune', {
      method: 'POST',
      body: JSON.stringify({ days }),
    }),
  updates: (fresh = false) => api<UpdatesResponse>(`/api/updates${fresh ? '?fresh=1' : ''}`),
  saveUpdateConfig: (payload: {
    managerRepo?: string | null
    superagentRepo?: string | null
    superagentBranch?: string | null
  }) =>
    api<{
      ok: boolean
      updates: { managerRepo: string | null; superagentRepo: string | null; superagentBranch: string | null }
    }>(
      '/api/updates/config',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  applySuperagentUpdate: (tag?: string) =>
    api<SuperagentApplyResult>('/api/updates/superagent/apply', {
      method: 'POST',
      body: JSON.stringify({ tag }),
    }),
  pullSuperagentSource: (branch?: string) =>
    api<SuperagentApplyResult>('/api/updates/superagent/pull', {
      method: 'POST',
      body: JSON.stringify({ branch }),
    }),
  rollbackSuperagent: () =>
    api<SuperagentApplyResult>('/api/updates/superagent/rollback', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  startBootstrap: (withLark = false) =>
    api<BootstrapJobState>('/api/bootstrap/init', {
      method: 'POST',
      body: JSON.stringify({ withLark }),
    }),
  readBootstrapJob: (id: string) => api<BootstrapJobState>(`/api/bootstrap/jobs/${id}`),
  latestBootstrapJob: () => api<{ job: BootstrapJobState | null }>('/api/bootstrap/latest'),
  proxyConfig: () => api<ProxyConfigResponse>('/api/proxy'),
  saveProxyConfig: (payload: { url?: string; noProxy?: string }) =>
    api<ProxyConfigResponse>('/api/proxy', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  testProxy: (url?: string) =>
    api<ProxyTestResponse>('/api/proxy/test', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}
