import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectMeta } from '../../src/server/infra/dsh-client.js'
import type { WorkflowTemplate } from '../../src/shared/types.js'

const memory = vi.hoisted(() => ({
  project: {} as ProjectMeta,
  template: null as WorkflowTemplate | null,
  files: new Map<string, string>(), running: false,
  settings: {} as any, stream: vi.fn(), remove: vi.fn(),
  applyTemplate: vi.fn(), syncSkills: vi.fn(), syncMcps: vi.fn(), syncPrepare: vi.fn(), run: vi.fn(),
}))
vi.mock('../../src/server/infra/dsh-client.js', () => ({
  health: async () => ({ state: 'ready' }), keyFromEnv: () => '', listDir: () => [], panelToken: () => undefined,
  removePersistedPanelToken: vi.fn(),
  readOverlay: () => ({ host: '127.0.0.1', port: 3456 }),
  readProject: () => structuredClone(memory.project),
  readProfilePackage: () => ({ dependencies: {}, bundles: [] }),
  management: async () => ({
    base: 'http://isolated', token: 'fake',
    get: async (path: string) => path === 'state' ? { health: { runtime: { state: 'ready' } } } : structuredClone(memory.settings),
  }),
}))
vi.mock('../../src/server/infra/exec.js', () => ({
  PATHS: { root: '/isolated', bin: '/isolated/bin', dshHome: '/isolated/dsh-home' },
  PROJECTS: '/isolated/data/projects', PROFILES: '/isolated/dsh-home/profiles',
  LOGS: '/isolated/logs', MODELS: '/isolated/config/models.patch.yml', PORT: 3090, RUNTIME: '/isolated',
  isPortListening: () => memory.running, getPanelProxyEnabled: () => false, proxyEnv: () => ({}),
  run: (...args: unknown[]) => memory.run(...args),
  runStreaming: (...args: unknown[]) => memory.stream(...args),
}))
vi.mock('../../src/server/infra/runtime.js', () => ({
  IS_WIN_HOST: false, USES_WSL: false, WSL_INFO: {},
  rtExists: (path: string) => memory.files.has(path), rtMkdir: vi.fn(),
  rtReadText: (path: string) => memory.files.get(path) ?? '', rtStat: () => ({ mtimeMs: 0 }),
  rtRemoveFileSync: (path: string) => memory.files.delete(path), rtRemoveTree: memory.remove, toHostPath: (path: string) => path,
  rtWriteText: (path: string, text: string) => {
    memory.files.set(path, text)
    if (path.endsWith('/project.json')) memory.project = JSON.parse(text)
  },
}))
vi.mock('../../src/server/services/catalog.js', () => ({
  listDownloaded: () => [], specName: (value: string) => value,
  clearProfileModel: vi.fn(), downloadPlugins: vi.fn(), writeProfileModel: vi.fn(), writeProfileProviders: vi.fn(),
}))
vi.mock('../../src/server/services/identity.js', () => ({
  readDingtalkIdentity: () => undefined, resolveRepositoryIdentity: () => undefined,
  resolveGithubCli: () => '/isolated/gh', getRepositoryIdentityToken: () => '', resolveFeishuCli: () => '/isolated/lark',
}))
vi.mock('../../src/server/services/local-agents/index.js', () => ({ resolveProfileAgentRuntimeEnv: async () => ({}) }))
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

import * as profile from '../../src/server/services/profile.js'
import { saveProfileSource } from '../../src/server/services/profile/source-save.js'
import { PROFILE_SOURCE_BY_ID } from '../../src/web/sources/strategies.js'

const { createProfile, profileSource, serviceAction } = profile
const demo = { name: 'demo', port: 3456, repo: 'team/app', allow: 'tester' }
const project = '/isolated/data/projects/demo'
const marker = `${project}/.manager-creation`
const overlay = `${project}/machine.patch.yml`
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.clearAllMocks()
  memory.project = {}
  memory.template = null
  memory.files.clear()
  memory.running = false
  memory.settings = {}
  memory.stream.mockImplementation(async (_command, _args, _timeout, env) => {
    memory.running = true
    memory.files.set(marker, env.MANAGER_CREATION_ID)
    memory.files.set(overlay, '- id: dsh-superagent\n  config:\n    stateDir: /isolated/state\n')
    return { ok: true, stdout: 'fake created', stderr: '' }
  })
  memory.applyTemplate.mockResolvedValue({ ok: true })
  memory.syncSkills.mockResolvedValue({ envChanged: false })
  memory.syncMcps.mockResolvedValue({ envChanged: false, overlayChanged: false, mcpJsonChanged: false })
  memory.syncPrepare.mockResolvedValue(true)
  memory.run.mockResolvedValue({ ok: true, stdout: '', stderr: '' })
})

describe('Profile 创建装配与下次启动同步', () => {
  it('仅显式 reviewGate 时也应用执行器规则，不依赖模板或技能非空', async () => {
    await createProfile({ ...demo, reviewGate: true })
    expect(memory.files.has(marker)).toBe(false)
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
    await createProfile({ ...demo, templateId: 'custom', branch: 'maintenance', executorType: 'codex' })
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

  it('残留项目数据没有 overlay 和 DSH Profile 时也禁止覆盖或回滚', async () => {
    memory.files.set(project, 'existing directory')
    memory.files.set(`${project}/state/tickets.db`, 'existing tickets')
    await expect(createProfile(demo)).rejects.toThrow('已保留原数据')
    expect(memory.stream).not.toHaveBeenCalled()
    expect(memory.remove).not.toHaveBeenCalled()
  })

  it('检查后被另一个任务占用时不删除其数据', async () => {
    memory.stream.mockImplementationOnce(async () => {
      memory.files.set(marker, 'another-attempt')
      return { ok: false, stderr: 'already exists' }
    })
    await expect(createProfile(demo)).rejects.toThrow('already exists')
    expect(memory.remove).not.toHaveBeenCalled()
    expect(memory.run).not.toHaveBeenCalled()
  })

  it('脚本成功返回时若目录已被换走，停止写入并保留数据', async () => {
    memory.stream.mockImplementationOnce(async () => {
      memory.files.set(marker, 'another-attempt')
      memory.files.set(`${project}/project.json`, 'old project')
      return { ok: true, stdout: '' }
    })
    await expect(createProfile(demo)).rejects.toThrow('无法确认新项目目录的归属')
    expect(memory.files.get(`${project}/project.json`)).toBe('old project')
    expect(memory.remove).not.toHaveBeenCalled()
  })

  it('创建脚本已独占目录后失败只清理本次创建的资源', async () => {
    memory.stream.mockImplementationOnce(async (_command, _args, _timeout, env) => {
      memory.files.set(marker, env.MANAGER_CREATION_ID)
      return { ok: false, stderr: 'clone failed' }
    })
    await expect(createProfile({ ...demo, clone: '/outside/repo' })).rejects.toThrow('clone failed')
    expect(memory.remove.mock.calls.map(([path]) => path)).toEqual([
      '/isolated/dsh-home/profiles/demo', '/isolated/bin/superagent-cli-demo', '/isolated/bin/superagent-service-demo', project,
    ])
  })

  it('停止服务期间若已换成其他实例则终止回滚', async () => {
    memory.stream.mockImplementationOnce(async (_command, _args, _timeout, env) => {
      memory.files.set(marker, env.MANAGER_CREATION_ID)
      return { ok: false, stderr: 'setup failed' }
    })
    memory.run.mockImplementationOnce(async () => {
      memory.files.set(marker, 'other-project')
      return { ok: true, stderr: '', stdout: '' }
    })
    await expect(createProfile(demo)).rejects.toThrow('项目已更换')
    expect(memory.remove).not.toHaveBeenCalled()
  })

  it.each(['', '    profileId: "" # old\r\n', "    profileId: '  '\r\n"])('启动补齐旧 Profile 标识并保留其他条目 %s', async oldField => {
    const header = '- id: dsh-superagent-feishu\r\n  config:\r\n    profileId: custom-bot\r\n'
    const tail = '    stateDir: /state\r\n- id: other\r\n  disabled: true\r\n'
    memory.files.set(overlay, `${header}- id: dsh-superagent\r\n  config:\r\n${oldField}${tail}`)
    await serviceAction('demo', 'start')
    const patched = memory.files.get(overlay)
    expect(patched).toBe(`${header}- id: dsh-superagent\r\n  config:\r\n    profileId: "demo"${oldField.includes('#') ? ' # old' : ''}\r\n${tail}`)
    await serviceAction('demo', 'restart')
    expect(memory.files.get(overlay)).toBe(patched)
  })

  it('重启保留自定义远程标识', async () => {
    const original = '- id: dsh-superagent\n  config:\n    profileId: "prod-team" # custom\n    stateDir: /state\n'
    memory.files.set(overlay, original)
    await serviceAction('demo', 'restart')
    expect(memory.files.get(overlay)).toBe(original)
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

describe('飞书来源和名单策略一起保存', () => {
  const writes: Array<{ block: string; revision: number; value: any }> = []
  const request = (syncChat: string, creating = false) => {
    const strategy = PROFILE_SOURCE_BY_ID.feishu
    const state = { ...strategy.defaultState(true), chatId: 'oc_Target', identityRef: 'robot', syncChat }
    const { extraPayload, config, meta } = strategy.buildSaveArgs(state, '/isolated')
    return {
      id: 'feishu', enabledRow: true, ...extraPayload, value: { enabled: true, config }, meta: { feishu: meta },
      ...creating ? {} : { revision: 4, policyRevision: 9 },
    }
  }

  beforeEach(() => {
    writes.length = 0
    memory.settings = {
      sources: [{ id: 'feishu', revision: 4, value: { enabled: false, config: {} } }],
      blocks: { policy: { revision: 9, value: { sources: { feishu: { syncChat: 'oc_Old', allowed: [{ id: 'old' }] } } } } },
    }
    vi.stubGlobal('fetch', vi.fn(async (url: string, opts: RequestInit) => {
      const write = { block: url.split('/').at(-1), ...JSON.parse(String(opts.body)) }
      writes.push(write)
      return { ok: true, json: async () => ({ revision: write.revision + 1 }) }
    }))
  })

  it.each(['', 'oc_New'])('可清空或更新同步群 %s 而不覆盖名单', async syncChat => {
    await profileSource('demo', 3456, request(syncChat))
    expect(writes.map(w => [w.block, w.revision])).toEqual([['policy', 9], ['source:feishu', 4]])
    expect(writes[0].value.sources.feishu).toEqual({ syncChat, allowed: [{ id: 'old' }] })
    expect(memory.project.feishu?.syncChat).toBe(syncChat || null)
  })

  it('创建时按新实例的策略版本写入，机器人身份保存在来源下', async () => {
    await createProfile({ ...demo, source: request('oc_New', true) })
    expect(writes[0]).toMatchObject({ block: 'policy', revision: 9, value: { sources: { feishu: { syncChat: 'oc_New' } } } })
    expect(memory.project.feishu?.identityRef).toBe('robot')
    expect(memory.project).not.toHaveProperty('identityRef')
  })

  it.each([undefined, 8])('策略版本 %s 无效时任何配置都不写入', async policyRevision => {
    await expect(profileSource('demo', 3456, { ...request('oc_New'), policyRevision })).rejects.toThrow('策略配置')
    expect(writes).toEqual([])
    expect(memory.project.feishu).toBeUndefined()
  })

  it('来源写失败按自己的策略提交版本补偿，项目元数据不变', async () => {
    const regular = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementationOnce(regular).mockRejectedValueOnce(new Error('source failure'))
    await expect(profileSource('demo', 3456, request('oc_New'))).rejects.toThrow('source failure')
    expect(writes.map(w => [w.block, w.revision, w.value.sources.feishu.syncChat])).toEqual([
      ['policy', 9, 'oc_New'], ['policy', 10, 'oc_Old'],
    ])
    expect(memory.project.feishu).toBeUndefined()
  })

  describe('来源保存与重启', () => {
    const original = '- id: dsh-superagent\n  config:\n    profileId: "demo"\n'
    const active = `${original}- id: dsh-superagent-feishu\n  disabled: false\n`
    const configure = (running = false) => {
      memory.running = running
      memory.files.set(overlay, original)
      const service = vi.spyOn(profile, 'serviceAction').mockImplementation(async (_name, action) => ({ ok: true, action }))
      const ready = vi.spyOn(profile, 'waitReady').mockResolvedValue(true)
      return { service, ready }
    }

    it.each(['失败', '异常', '跳过', '超时'])('首次启用已保存，重启%s时保留完整配置', async mode => {
      const { service, ready } = configure()
      service.mockResolvedValueOnce({ ok: true, action: 'start' })
      if (mode === '异常') service.mockRejectedValueOnce(new Error('internal failure'))
      if (mode === '失败') service.mockResolvedValueOnce({ action: 'restart', ok: false, output: 'internal failure' })
      if (mode === '跳过') service.mockResolvedValueOnce({ action: 'restart', ok: true, skipped: true })
      if (mode === '超时') ready.mockResolvedValueOnce(true).mockResolvedValueOnce(false)

      const result = await saveProfileSource('demo', request('oc_New'))
      expect(result).toMatchObject({ saved: true, pendingRestart: true, restarted: false, revision: 5 })
      expect(result.warning).toContain(mode === '超时' ? '尚未就绪' : '重启')
      expect(result.warning).not.toContain('internal failure')
      expect(service.mock.calls.map(([, action]) => action)).toEqual(['start', 'restart'])
      expect(memory.files.get(overlay)).toBe(active)
      expect(memory.project.feishu).toMatchObject({ identityRef: 'robot', syncChat: 'oc_New' })
      expect(writes.map(write => write.block)).toEqual(['policy', 'source:feishu'])
    })

    it.each([true, false])('首次启用预备阶段超时，恢复原配置与运行状态 running=%s', async running => {
      const { service, ready } = configure(running)
      ready.mockResolvedValueOnce(false)
      await expect(saveProfileSource('demo', request('oc_New'))).rejects.toThrow('尚未就绪')
      expect(service.mock.calls.map(([, action]) => action)).toEqual(running ? ['restart', 'restart'] : ['start', 'stop'])
      expect(memory.files.get(overlay)).toBe(original)
      expect(memory.project.feishu).toBeUndefined()
      expect(writes).toEqual([])
    })

    it('首次启用时遇到明确停机意图，恢复覆盖层且不强行再启动服务', async () => {
      const { service, ready } = configure()
      service.mockResolvedValueOnce({ action: 'start', ok: true, skipped: true })
      await expect(saveProfileSource('demo', request('oc_New'))).rejects.toThrow('已跳过')
      expect(service).toHaveBeenCalledTimes(1)
      expect(ready).not.toHaveBeenCalled()
      expect(memory.files.get(overlay)).toBe(original)
      expect(writes).toEqual([])
    })

    it('首次启用后来源写入失败，同时撤回策略更新和覆盖层变更', async () => {
      const { service } = configure()
      const regular = vi.mocked(fetch).getMockImplementation()!
      vi.mocked(fetch).mockImplementationOnce(regular).mockRejectedValueOnce(new Error('source failure'))
      await expect(saveProfileSource('demo', request('oc_New'))).rejects.toThrow('source failure')
      expect(service.mock.calls.map(([, action]) => action)).toEqual(['start', 'stop'])
      expect(memory.files.get(overlay)).toBe(original)
      expect(memory.project.feishu).toBeUndefined()
      expect(writes.map(write => write.value.sources.feishu.syncChat)).toEqual(['oc_New', 'oc_Old'])
    })

    it('已有来源保存后等待就绪再返回重启成功', async () => {
      const { service, ready } = configure(true)
      memory.files.set(overlay, active)
      await expect(saveProfileSource('demo', request('oc_New'))).resolves.toMatchObject({
        saved: true, pendingRestart: false, restarted: true, revision: 5,
      })
      expect(service.mock.calls.map(([, action]) => action)).toEqual(['restart'])
      expect(ready).toHaveBeenCalledWith('demo', 30_000)
    })

    it('已有来源指定暂缓重启时不会重启服务', async () => {
      const { service, ready } = configure(true)
      memory.files.set(overlay, active)
      await expect(saveProfileSource('demo', { ...request('oc_New'), restart: false })).resolves.toMatchObject({
        saved: true, pendingRestart: true, restarted: false,
      })
      expect(service).not.toHaveBeenCalled()
      expect(ready).not.toHaveBeenCalled()
    })

    it.each([true, false])('关闭来源保存配置后按原运行状态处理重启 running=%s', async running => {
      const { service, ready } = configure(running)
      memory.files.set(overlay, active)
      memory.project = { feishu: { identityRef: 'robot' } }
      ready.mockResolvedValueOnce(false)
      await expect(saveProfileSource('demo', { id: 'feishu', feishuRow: false })).resolves.toMatchObject({
        saved: true, disabled: true, pendingRestart: running, restarted: false,
      })
      expect(service.mock.calls.map(([, action]) => action)).toEqual(running ? ['restart'] : [])
      expect(memory.files.get(overlay)?.trim()).toBe(original.trim())
      expect(memory.project.feishu).toBeNull()
      expect(writes).toEqual([])
    })
  })
})
