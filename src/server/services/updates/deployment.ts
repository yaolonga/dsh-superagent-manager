import { posix } from 'node:path'
import type { SuperagentApplyResult } from '../../../shared/types.js'
import { checked, errorMessage, type UpdateDeploymentIo } from './io.js'
import { cleanupUpdatePath, validateUpdatePaths } from './paths.js'
import { recoverableBundleUpdate } from './recovery.js'
import { isDshCompatible } from './semver.js'
import { prepareBundle, verifyArtifact, type PreparedBundle } from './staging.js'

export interface UpdateStateRecord {
  previousCommit: string | null
  previousTag: string | null
  currentCommit: string | null
  currentTag: string | null
  updatedAt: string
}

export interface BundleDeploymentOptions {
  bundleDir: string
  stateFile: string
  targetCommit: string
  targetLabel: string
  dshVersion: string | null
  forceRestart?: boolean
  currentTag?: string | null
  targetStateTag?: string | null
}

/** 安装、构建在副本完成；推广源码、产物及更新记录构成一个可恢复边界。 */
export async function deployBundle(
  options: BundleDeploymentOptions,
  io: UpdateDeploymentIo,
): Promise<SuperagentApplyResult> {
  const { bundleDir: bundle, stateFile, targetCommit, targetLabel, dshVersion } = options
  validateUpdatePaths(bundle, stateFile)
  const before = await checked(io, 'git', ['-C', bundle, 'rev-parse', 'HEAD'], '读取当前 commit 失败')
  const beforeCommit = before.stdout.trim()
  if (!/^[a-f\d]{40,64}$/i.test(beforeCommit) || !/^[a-f\d]{40,64}$/i.test(targetCommit))
    throw new Error('更新 commit 格式不合法，已停止更新')
  const tag = await io.run('git', ['-C', bundle, 'describe', '--tags', '--exact-match'], 10_000)
  const beforeTag = options.currentTag === undefined ? (tag.ok ? tag.stdout.trim() : null) : options.currentTag
  const pkg = await checked(
    io, 'git', ['-C', bundle, 'show', `${targetCommit}:package.json`], `版本墙拦截：无法读取 ${targetLabel} 的 package.json`,
  )
  let nextPkg: { engines?: { dsh?: string } }
  try {
    nextPkg = JSON.parse(pkg.stdout)
  } catch {
    throw new Error(`版本墙拦截：无法解析 ${targetLabel} 的 package.json，已停止更新`)
  }
  const engines = nextPkg?.engines?.dsh ? String(nextPkg.engines.dsh).trim() : null
  if (engines && !isDshCompatible(dshVersion, engines))
    throw new Error(`版本墙拦截：${targetLabel} 要求 DSH CLI ${engines}，当前内置版本为 ${dshVersion ?? '未知'}。请先升级 dsh-superagent-manager。`)
  const diff = await checked(
    io, 'git', ['-C', bundle, 'diff', '--no-ext-diff', '--name-only', '-z', beforeCommit, targetCommit, '--'],
    '读取版本差异失败，已停止更新',
  )
  const changed = diff.stdout.split('\0').filter(Boolean)
  const needInstall = !io.exists(posix.join(bundle, 'node_modules')) || changed.some(f => /^(pnpm-lock\.yaml|package\.json)$/.test(f))
  const needBuild = needInstall || !io.exists(posix.join(bundle, 'lib', 'index.js')) ||
    changed.some(f => /^(src\/|lib\/|tsdown\.config\.ts$|package\.json$)/.test(f))
  const needRestart = Boolean(options.forceRestart) || needBuild || changed.length === 0 ||
    changed.some(f => /^(src\/|lib\/|prompts\/|locale\/|skills\/|cordis\.patch\.yml$|package\.json$|tsdown\.config\.ts$)/.test(f))
  const base = {
    from: beforeTag || beforeCommit.slice(0, 7), to: targetLabel, tag: targetLabel,
    installed: false, built: false, needRestart: false, runningProfiles: [] as string[],
  }
  let prepared: PreparedBundle | undefined
  if (needInstall || needBuild) {
    try {
      prepared = await prepareBundle({ bundleDir: bundle, targetCommit, needInstall, needBuild }, io)
    } catch (error) {
      return { ...base, ok: false, error: errorMessage(error) }
    }
  }
  const result = await recoverableBundleUpdate({ bundleDir: bundle, stateFile, beforeCommit }, io, async backup => {
    await checked(
      io, 'git', ['-C', bundle, 'checkout', '--quiet', '-f', '-B', 'deploy', targetCommit], `切换到 ${targetLabel} 失败`, 0,
    )
    if (prepared) {
      await checked(io, 'mkdir', ['--', posix.join(backup, 'replaced')], '保留推广前产物失败', 0)
      for (const name of ['lib', 'node_modules']) {
        const destination = posix.join(bundle, name)
        if (io.exists(destination))
          await checked(io, 'mv', ['--', destination, posix.join(backup, 'replaced', name)], '暂存旧产物失败', 0)
        // ready 是构建进程未持有的独立文件副本，rename 缩短共享路径切换窗口。
        await checked(io, 'mv', ['--', posix.join(prepared.artifacts, name), destination], '推广更新产物失败', 0)
        await verifyArtifact(io, destination)
      }
    }
    if (!io.exists(posix.join(bundle, 'lib', 'index.js'))) throw new Error('更新后插件入口缺失')
    const head = await checked(io, 'git', ['-C', bundle, 'rev-parse', 'HEAD'], '核验更新版本失败')
    if (head.stdout.trim() !== targetCommit) throw new Error('更新后的源码提交与目标版本不符')
    const record: UpdateStateRecord = {
      previousCommit: beforeCommit, previousTag: beforeTag, currentCommit: targetCommit,
      currentTag: options.targetStateTag === undefined ? targetLabel : options.targetStateTag,
      updatedAt: new Date().toISOString(),
    }
    io.writeText(stateFile, `${JSON.stringify(record, null, 2)}\n`)
  })
  if (!result.ok)
    return { ...base, ok: false, error: `${result.error}${prepared ? `；隔离目录保留在 ${[...prepared.retained, prepared.directory].join('、')}` : ''}` }
  const cleanupWarning = prepared ? await cleanupUpdatePath(io, bundle, prepared.directory) : undefined
  const warnings = [result.warning, cleanupWarning,
    prepared?.retained.length ? `失败安装的隔离目录保留在 ${prepared.retained.join('、')}` : undefined,
  ].filter(Boolean)
  return {
    ...base, ok: true, installed: needInstall, built: needBuild, needRestart,
    ...(warnings.length ? { error: warnings.join('；') } : {}),
  }
}
