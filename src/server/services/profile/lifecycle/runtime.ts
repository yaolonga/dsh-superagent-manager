import { posix } from 'node:path'
import { listDir, readOverlay, readProject } from '../../../infra/dsh-client.js'
import { PATHS, PROFILES, PROJECTS, isPortListening, run } from '../../../infra/exec.js'
import { rtChmod, rtExists, rtMkdir, rtReadText, rtWriteText, toHostPath } from '../../../infra/runtime.js'
import { createProfileLifecycleController } from './controller.js'
import { recoverProfilesOnStartup } from './recovery.js'
import { createProfileLifecycleStore } from './store.js'
import type { LifecycleIdentity, RecoveryServiceState } from './types.js'

const controlEnv = {
  HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '', ALL_PROXY: '', all_proxy: '',
  NO_PROXY: '127.0.0.1,localhost,::1', no_proxy: '127.0.0.1,localhost,::1',
}

const creatingProfiles = new Set<string>()
export const isProfileCreationPending = (name: string) => creatingProfiles.has(name)

/** 创建脚本直接启停服务，创建期间暂缓用户启停，避免中间身份覆盖停止意图。 */
export async function withProfileCreation<T>(name: string, action: () => Promise<T>): Promise<T> {
  if (creatingProfiles.has(name)) throw new Error('项目正在创建，请完成后再操作')
  creatingProfiles.add(name)
  try { return await action() }
  finally { creatingProfiles.delete(name) }
}

export function profileLifecycleIdentity(name: string): LifecycleIdentity {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.includes('..')) throw new Error('非法的 Profile 名')
  const overlay = readOverlay(name)
  if (!overlay.port) throw new Error('这台设备的 machine 覆盖层里没有端口')
  const projectFile = posix.join(PROJECTS, name, 'project.json')
  // 损坏的元数据不能降级成空身份，防止误恢复另一个同名实例。
  const project = rtExists(projectFile) ? JSON.parse(rtReadText(projectFile)) : readProject(name)
  const stateDir = overlay.stateDir || posix.join(PROJECTS, name, 'state')
  return {
    profile: name,
    runtimeRoot: posix.resolve(PATHS.root),
    projectCreatedAt: typeof project.createdAt === 'string' ? project.createdAt : null,
    stateDir: posix.isAbsolute(stateDir) ? posix.normalize(stateDir)
      : posix.resolve(PATHS.root, 'bundles', 'dsh-superagent', stateDir),
    port: overlay.port,
  }
}

let store: ReturnType<typeof createProfileLifecycleStore> | undefined
export function profileLifecycleStore() {
  return store ??= createProfileLifecycleStore(PATHS.lifecycleFile, {
    toHostPath,
    ensureDir: rtMkdir,
    writeText: (path, text) => rtWriteText(path, text, 0o600),
    applyPermissions: rtChmod,
  })
}

export async function profileServiceState(identity: LifecycleIdentity): Promise<RecoveryServiceState> {
  const script = posix.join(PATHS.root, 'bundles', 'dsh-superagent', 'scripts', 'dsh-superagent')
  const result = await run('python3', [script, '--profile', identity.profile, '--url',
    `http://127.0.0.1:${identity.port}`, 'status'], 15_000, controlEnv)
  // status 的 1/2/3 分别可以表示停止、组件异常、等待配置；都仍返回有效进程信息。
  let value: unknown
  try { value = JSON.parse(result.stdout) }
  catch { throw new Error(`读取 ${identity.profile} 服务状态失败：${result.stderr || '返回格式不正确'}`) }
  const state = value as { pids?: unknown; manually_stopped?: unknown }
  if (!Array.isArray(state?.pids) || state.pids.some(pid => !Number.isInteger(pid) || pid <= 0) ||
    typeof state.manually_stopped !== 'boolean') throw new Error('服务状态缺少有效进程信息')
  return { pids: state.pids as number[], manuallyStopped: state.manually_stopped }
}

export function profileLifecycleController(
  invoke: Parameters<typeof createProfileLifecycleController>[0]['invoke'],
) {
  return createProfileLifecycleController({ store: profileLifecycleStore(), identity: profileLifecycleIdentity, invoke })
}

export async function rememberCreatedProfile(name: string, controller: ReturnType<typeof profileLifecycleController>) {
  const state = await profileServiceState(profileLifecycleIdentity(name))
  if (state.pids.length !== 1 || state.manuallyStopped) throw new Error('项目已创建，但服务未运行，未登记自动恢复')
  controller.rememberRunning(name)
}

export async function recoverRuntimeProfiles(
  start: (identity: LifecycleIdentity, revision: number) => ReturnType<ReturnType<typeof profileLifecycleController>['execute']>,
  signal: AbortSignal,
) {
  return recoverProfilesOnStartup({
    identities: () => listDir(PROFILES).filter(entry => entry.isDirectory()).flatMap(entry => {
      try { return [profileLifecycleIdentity(entry.name)] }
      catch (error) {
        console.warn(`[profile-recovery] 跳过无法识别的 Profile ${entry.name}：${error instanceof Error ? error.message : error}`)
        return []
      }
    }),
    store: profileLifecycleStore(),
    status: profileServiceState,
    isPortListening,
    start: async identity => {
      if (!rtExists(posix.join(PROJECTS, identity.profile, 'machine.patch.yml'))) {
        return { action: 'start', ok: true, skipped: true, output: '项目已删除，跳过恢复' }
      }
      const record = profileLifecycleStore().read(identity)
      if (!record || signal.aborted) return { action: 'start', ok: true, skipped: true }
      const result = await start(identity, record.revision)
      if (!result.ok || result.skipped) return result
      const state = await profileServiceState(identity)
      if (state.manuallyStopped) return { ...result, skipped: true }
      return state.pids.length === 1 ? { ...result, verified: true } : {
        ...result, ok: false, verified: false, error: '恢复启动后未找到唯一的服务进程',
      }
    },
    signal,
    log: message => console.log(`[profile-recovery] ${message}`),
  })
}
