import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectMeta } from '../../src/server/infra/dsh-client.js'
import type { WorkflowTemplate } from '../../src/shared/types.js'

const memory = vi.hoisted(() => ({
  project: {} as ProjectMeta,
  template: null as WorkflowTemplate | null,
  files: new Map<string, string>(), running: false,
  applyTemplate: vi.fn(), syncSkills: vi.fn(), syncMcps: vi.fn(), syncPrepare: vi.fn(), run: vi.fn(),
}))
vi.mock('../../src/server/infra/dsh-client.js', () => ({
  health: async () => ({ state: 'ready' }), keyFromEnv: () => '', listDir: () => [], panelToken: () => undefined,
  readOverlay: () => ({ host: '127.0.0.1', port: 3456 }),
  readProject: () => structuredClone(memory.project),
  readProfilePackage: () => ({ dependencies: {}, bundles: [] }),
  management: async () => ({
    base: 'http://isolated', token: 'fake',
    get: async (path: string) => path === 'state' ? { health: { runtime: { state: 'ready' } } } : {},
  }),
}))
vi.mock('../../src/server/infra/exec.js', () => ({
  PATHS: { root: '/isolated', bin: '/isolated/bin', dshHome: '/isolated/dsh-home' },
  PROJECTS: '/isolated/data/projects', PROFILES: '/isolated/dsh-home/profiles',
  LOGS: '/isolated/logs', MODELS: '/isolated/config/models.patch.yml', PORT: 3090, RUNTIME: '/isolated',
  isPortListening: () => memory.running, getPanelProxyEnabled: () => false, proxyEnv: () => ({}),
  run: (...args: unknown[]) => memory.run(...args),
  runStreaming: async () => { memory.running = true; return { ok: true, stdout: 'fake created', stderr: '' } },
}))
vi.mock('../../src/server/infra/runtime.js', () => ({
  IS_WIN_HOST: false, USES_WSL: false, WSL_INFO: {},
  rtExists: (path: string) => memory.files.has(path), rtMkdir: vi.fn(),
  rtReadText: (path: string) => memory.files.get(path) ?? '', rtStat: () => ({ mtimeMs: 0 }),
  rtRemoveFileSync: vi.fn(), rtRemoveTree: vi.fn(), toHostPath: (path: string) => path,
  rtWriteText: (path: string, text: string) => {
    memory.files.set(path, text)
    if (path.endsWith('/project.json')) memory.project = JSON.parse(text)
  },
}))
vi.mock('../../src/server/services/catalog.js', () => ({
  listDownloaded: () => [], specName: (value: string) => value,
  clearProfileModel: vi.fn(), downloadPlugins: vi.fn(), writeProfileModel: vi.fn(), writeProfileProviders: vi.fn(),
}))
vi.mock('../../src/server/services/identity.js', () => ({ readDingtalkIdentity: () => undefined }))
vi.mock('../../src/server/services/skills.js', () => ({
  listSkills: () => [{ id: 'skill-one' }], ensureProfileServiceLoadsSkillsEnv: vi.fn(),
  syncProfileSkillsAndEnv: (...args: unknown[]) => memory.syncSkills(...args),
}))
vi.mock('../../src/server/services/mcps.js', () => ({
  listMcps: () => [{ id: 'mcp-one' }], syncProfileMcpsAndEnv: (...args: unknown[]) => memory.syncMcps(...args),
}))
vi.mock('../../src/server/services/templates.js', () => ({
  getTemplate: () => memory.template,
  assertSafeClonePath: (value: string) => value,
}))
vi.mock('../../src/server/services/workflow-apply.js', () => ({
  syncExecutorPrepareRuntime: (...args: unknown[]) => memory.syncPrepare(...args),
}))
vi.mock('../../src/server/services/profile/environment.js', () => ({
  applyWorkflowTemplateToProfile: (...args: unknown[]) => memory.applyTemplate(...args),
  getProfileSharedEnvState: vi.fn(), saveProfileSharedEnv: vi.fn(), saveProfileSkillsConfig: vi.fn(), saveProfileMcpsConfig: vi.fn(),
}))

// 此文件验证创建装配；生命周期队列、持久化与恢复在 profile-lifecycle 中独立覆盖。
vi.mock('../../src/server/services/profile/lifecycle/runtime.js', () => ({
  isProfileCreationPending: () => false,
  withProfileCreation: (_name: string, action: () => Promise<unknown>) => action(),
  profileLifecycleController: (invoke: (name: string, action: string) => Promise<unknown>) => ({
    execute: invoke,
    remove: (_name: string, action: () => Promise<unknown>) => action(),
  }),
  rememberCreatedProfile: vi.fn(),
  recoverRuntimeProfiles: vi.fn(),
}))

import { createProfile, serviceAction } from '../../src/server/services/profile.js'

beforeEach(() => {
  vi.clearAllMocks()
  memory.project = {}
  memory.template = null
  memory.files.clear()
  memory.running = false
  memory.applyTemplate.mockResolvedValue({ ok: true })
  memory.syncSkills.mockResolvedValue({ envChanged: false })
  memory.syncMcps.mockResolvedValue({ envChanged: false, overlayChanged: false, mcpJsonChanged: false })
  memory.syncPrepare.mockResolvedValue(true)
  memory.run.mockResolvedValue({ ok: true, stdout: '', stderr: '' })
})

describe('Profile 创建装配与下次启动同步', () => {
  it('仅显式 reviewGate 时也应用执行器规则，不依赖模板或技能非空', async () => {
    await createProfile({ name: 'demo', port: 3456, repo: 'team/app', reviewGate: true })
    expect(memory.applyTemplate).toHaveBeenCalledWith('demo', expect.objectContaining({
      templateId: null, reviewGate: true, executorType: 'dsh', baseBranch: '',
    }), expect.any(Object))
    expect(memory.files.get('/isolated/bin/dsh')).toContain('skills.env')
    const rendered = memory.files.get('/isolated/bin/new-project')!
    expect(rendered).toContain('BASE="/isolated"')
    expect(rendered).not.toContain('@ROOT@')
    expect(rendered).toContain('"$BASE/data/projects/$PROFILE/machine.patch.yml"')
    expect(rendered).toContain('"$BASE/toolchain/dsh/bin/dsh"')
    expect(rendered).not.toContain('"$BASE/projects/')
    expect(rendered).not.toContain('"$BASE/cli/')
  })

  it('模板默认技能与 MCP 一起初始化，显式基准分支覆盖模板默认值', async () => {
    memory.template = {
      id: 'custom', name: '自定义', description: '',
      workflow: { baseBranch: 'dev', branchPrefix: 'feature', linkNodeModules: false },
      executorDefaults: { reviewGate: true }, promptOverrides: {}, skills: ['skill-one'], mcps: ['mcp-one'],
    }
    await createProfile({ name: 'demo', port: 3456, repo: 'team/app', templateId: 'custom', branch: 'maintenance', executorType: 'codex' })
    expect(memory.project).toMatchObject({ templateId: 'custom', executorType: 'codex', skills: ['skill-one'], mcps: ['mcp-one'], branch: 'maintenance' })
    expect(memory.applyTemplate).toHaveBeenCalledWith('demo', expect.objectContaining({ baseBranch: 'maintenance', reviewGate: true }), expect.any(Object))
    expect(memory.syncSkills).toHaveBeenCalledWith('demo', expect.objectContaining({ skills: ['skill-one'], strictDependencies: true, baseBranch: 'maintenance' }))
    expect(memory.syncMcps).toHaveBeenCalledWith('demo', expect.objectContaining({ mcps: ['mcp-one'], strictDependencies: true, executorType: 'codex' }))
  })

  it('缺失技能在运行创建脚本前即拒绝', async () => {
    await expect(createProfile({ name: 'demo', port: 3456, repo: 'team/app', skills: ['missing'] })).rejects.toThrow('统一技能库中不存在')
    expect(memory.running).toBe(false)
    expect(memory.files.size).toBe(0)
  })

  it.each(['dev$(touch /tmp/unwanted)', 'main;echo injected', 'a..b', 'bad\nbranch'])(
    '不合法基准分支 %s 在任何运行时写入或进程启动前拒绝', async branch => {
      await expect(createProfile({ name: 'demo', port: 3456, repo: 'team/app', branch })).rejects.toThrow('基准分支格式不合法')
      expect(memory.running).toBe(false)
      expect(memory.files.size).toBe(0)
      expect(memory.applyTemplate).not.toHaveBeenCalled()
      expect(memory.syncSkills).not.toHaveBeenCalled()
      expect(memory.run).not.toHaveBeenCalled()
    },
  )

  it('停机保存留下的 pendingExecutorSync 在下次启动同步 prepare', async () => {
    memory.project = { repo: 'team/app', pendingExecutorSync: true }
    await expect(serviceAction('demo', 'start')).resolves.toMatchObject({ ok: true })
    expect(memory.syncPrepare).toHaveBeenCalledWith('demo', expect.any(Function))
    const ensure = memory.syncPrepare.mock.calls[0][1]
    ensure()
    expect(memory.files.get('/isolated/bin/dsh')).toContain('skills.env')
    expect(memory.files.get('/isolated/bin/prepare-profile-workspace')).toContain('PROFILE_SKILLS_DIR')
  })
})
