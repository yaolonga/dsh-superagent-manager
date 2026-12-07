import { beforeEach, describe, expect, it, vi } from 'vitest'

const memory = vi.hoisted(() => ({
  names: ['alpha'],
  execute: vi.fn(),
  state: vi.fn(),
  management: vi.fn(),
  run: vi.fn(() => { throw new Error('消费者测试禁止执行外部命令') }),
  write: vi.fn(() => { throw new Error('消费者测试禁止写入运行时') }),
}))

vi.mock('../../src/server/infra/dsh-client.js', () => ({
  listDir: () => memory.names.map((name) => ({ name, isDirectory: () => true })),
  readOverlay: () => ({ host: '127.0.0.1', port: 3456 }),
  readProject: () => ({}),
  management: (...args: unknown[]) => memory.management(...args),
  health: vi.fn(), keyFromEnv: () => '', panelToken: () => undefined,
  readProfilePackage: () => ({ dependencies: {}, bundles: [] }),
}))
vi.mock('../../src/server/infra/exec.js', () => ({
  PATHS: { root: '/isolated', bin: '/isolated/bin', dshHome: '/isolated/dsh-home' },
  PROJECTS: '/isolated/projects', PROFILES: '/isolated/profiles',
  LOGS: '/isolated/logs', MODELS: '/isolated/models.patch.yml', PORT: 3090, RUNTIME: '/isolated',
  isPortListening: () => false, getPanelProxyEnabled: () => false, proxyEnv: () => ({}),
  run: memory.run, runStreaming: memory.run,
}))
vi.mock('../../src/server/infra/runtime.js', () => ({
  IS_WIN_HOST: false, USES_WSL: false, WSL_INFO: {},
  rtExists: () => false, rtReadText: () => '', rtStat: () => ({ mtimeMs: 0 }),
  rtMkdir: memory.write, rtWriteText: memory.write,
  rtRemoveFileSync: memory.write, rtRemoveTree: memory.write,
  toHostPath: (path: string) => path,
}))
vi.mock('../../src/server/services/catalog.js', () => ({
  listDownloaded: () => [], specName: (value: string) => value,
  clearProfileModel: vi.fn(), downloadPlugins: vi.fn(), writeProfileModel: vi.fn(), writeProfileProviders: vi.fn(),
}))
vi.mock('../../src/server/services/identity.js', () => ({ readDingtalkIdentity: () => undefined }))
vi.mock('../../src/server/services/skills.js', () => ({
  listSkills: () => [], ensureProfileServiceLoadsSkillsEnv: vi.fn(), syncProfileSkillsAndEnv: vi.fn(),
}))
vi.mock('../../src/server/services/mcps.js', () => ({ listMcps: () => [], syncProfileMcpsAndEnv: vi.fn() }))
vi.mock('../../src/server/services/templates.js', () => ({
  getTemplate: () => null, assertSafeClonePath: (value: string) => value,
}))
vi.mock('../../src/server/services/workflow-apply.js', () => ({ syncExecutorPrepareRuntime: vi.fn() }))
vi.mock('../../src/server/services/profile/environment.js', () => ({
  applyWorkflowTemplateToProfile: vi.fn(), getProfileSharedEnvState: vi.fn(),
  saveProfileSharedEnv: vi.fn(), saveProfileSkillsConfig: vi.fn(), saveProfileMcpsConfig: vi.fn(),
}))
// 保留真实消费者；在生命周期边界返回结果，禁止进入服务脚本、状态库与真实 Profile。
vi.mock('../../src/server/services/profile/lifecycle/runtime.js', () => ({
  isProfileCreationPending: () => false,
  withProfileCreation: (_name: string, action: () => Promise<unknown>) => action(),
  profileLifecycleController: () => ({ execute: memory.execute }),
  rememberCreatedProfile: vi.fn(), recoverRuntimeProfiles: vi.fn(),
}))

import { restartIdleProfiles } from '../../src/server/services/profile.js'

beforeEach(() => {
  vi.clearAllMocks()
  memory.names = ['alpha']
  memory.state.mockReset().mockResolvedValue({ load: { running: 0 } })
  memory.management.mockReset().mockResolvedValue({ get: memory.state })
  memory.execute.mockReset().mockResolvedValue({ action: 'restart', ok: true })
})

describe('生命周期跳过结果的消费者契约', () => {
  it('维护重启被跳过时不计为 restarted，并保留生命周期给出的原原因', async () => {
    memory.execute.mockResolvedValue({ action: 'restart', ok: true, skipped: true, output: '项目已停止' })
    await expect(restartIdleProfiles()).resolves.toEqual({
      restarted: [], skipped: [{ name: 'alpha', reason: '项目已停止' }],
    })
    expect(memory.execute).toHaveBeenCalledOnce()
    expect(memory.execute).toHaveBeenCalledWith('alpha', 'restart', undefined)
    expect(memory.state).toHaveBeenCalledWith('state')
    expect(memory.run).not.toHaveBeenCalled()
    expect(memory.write).not.toHaveBeenCalled()
  })

  it('同一批次继续重启正常项目，普通成功结果仍计为 restarted', async () => {
    memory.names = ['alpha', 'beta']
    memory.execute.mockResolvedValueOnce({ action: 'restart', ok: true, skipped: true, output: '项目已停止' })
    memory.execute.mockResolvedValueOnce({ action: 'restart', ok: true, output: '服务已重启' })
    await expect(restartIdleProfiles()).resolves.toEqual({
      restarted: ['beta'], skipped: [{ name: 'alpha', reason: '项目已停止' }],
    })
    expect(memory.execute).toHaveBeenCalledTimes(2)
    expect(memory.execute).toHaveBeenNthCalledWith(2, 'beta', 'restart', undefined)
    expect(memory.run).not.toHaveBeenCalled()
    expect(memory.write).not.toHaveBeenCalled()
  })
})
