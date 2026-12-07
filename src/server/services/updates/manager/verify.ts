import { execFile } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'

const exec = promisify(execFile)
const MAX_EXPANDED = 256 * 1024 * 1024
const text = (buffer: Buffer, start: number, size: number) =>
  buffer
    .subarray(start, start + size)
    .toString('utf8')
    .split('\0')[0]
const octal = (buffer: Buffer, start: number, size: number): number => {
  const value = text(buffer, start, size).trim()
  if (!/^[0-7]*$/.test(value)) throw new Error('Release 压缩包包含非法 tar 数值')
  const result = value ? Number.parseInt(value, 8) : 0
  if (!Number.isSafeInteger(result)) throw new Error('Release 压缩包的文件大小不合法')
  return result
}

function unpackArchive(bytes: Buffer, destination: string) {
  const tar = gunzipSync(bytes, { maxOutputLength: MAX_EXPANDED })
  const seen = new Set<string>()
  let cursor = 0
  let pendingPath: string | undefined
  const pathFor = (name: string) => {
    if (
      !name.startsWith('package/') ||
      name.includes('\\') ||
      name.split('/').some((part) => part === '..') ||
      name.includes(':') ||
      name.includes('\0')
    ) {
      throw new Error('Release 压缩包包含越界或非法路径')
    }
    const target = resolve(destination, name)
    const rel = relative(destination, target)
    if (!rel || rel.startsWith(`..${sep}`) || isAbsolute(rel))
      throw new Error('Release 压缩包路径超出隔离目录')
    return target
  }
  while (cursor + 512 <= tar.length) {
    const header = tar.subarray(cursor, cursor + 512)
    if (header.every((byte) => byte === 0)) break
    let checksum = 0
    for (let i = 0; i < header.length; i++) checksum += i >= 148 && i < 156 ? 32 : header[i]
    if (checksum !== octal(header, 148, 8)) throw new Error('Release 压缩包 tar 头校验失败')
    const size = octal(header, 124, 12)
    const start = cursor + 512
    if (start + size > tar.length) throw new Error('Release 压缩包已截断')
    const prefix = text(header, 345, 155)
    const name = prefix ? `${prefix}/${text(header, 0, 100)}` : text(header, 0, 100)
    const kind = String.fromCharCode(header[156] || 48)
    const data = tar.subarray(start, start + size)
    if (kind === 'x') {
      let index = 0
      while (index < data.length) {
        const space = data.indexOf(32, index)
        const length = Number(data.subarray(index, space).toString())
        if (
          space <= index ||
          !Number.isSafeInteger(length) ||
          length <= space - index + 1 ||
          index + length > data.length
        )
          throw new Error('Release 压缩包 PAX 头损坏')
        const line = data.subarray(space + 1, index + length - 1).toString('utf8')
        if (line.startsWith('path=')) pendingPath = line.slice(5)
        index += length
      }
    } else if (kind === 'L') {
      pendingPath = text(data, 0, data.length).replace(/\n$/, '')
    } else if (kind === '5' || kind === '0' || kind === '\0') {
      const effectiveName = pendingPath ?? name
      pendingPath = undefined
      const target = pathFor(effectiveName)
      if (kind === '5') mkdirSync(target, { recursive: true, mode: 0o700 })
      else {
        if (seen.has(target)) throw new Error('Release 压缩包含重复文件')
        seen.add(target)
        if (seen.size > 10_000) throw new Error('Release 压缩包文件数量超过上限')
        mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
        writeFileSync(target, data, { flag: 'wx', mode: 0o600 })
      }
    } else if (kind !== 'g') throw new Error('Release 压缩包不允许链接或特殊文件')
    cursor = start + Math.ceil(size / 512) * 512
  }
  if (!seen.size) throw new Error('Release 压缩包没有文件')
}

function nodeCompatible(range: string, installed = process.versions.node): boolean {
  const parts = (v: string) => v.split('.').map(Number)
  const compare = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
  const actual = parts(installed)
  return range.split('||').some((alternative) => {
    const conditions = alternative.trim().split(/\s+/).filter(Boolean)
    return (
      conditions.length &&
      conditions.every((condition) => {
        const match = /^(>=|<=|>|<|\^|~|=)?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(condition)
        if (!match) return false
        const target = [Number(match[2]), Number(match[3] ?? 0), Number(match[4] ?? 0)]
        const diff = compare(actual, target)
        switch (match[1]) {
          case '>=':
            return diff >= 0
          case '>':
            return diff > 0
          case '<=':
            return diff <= 0
          case '<':
            return diff < 0
          case '^':
            return diff >= 0 && actual[0] === target[0] && (target[0] > 0 || actual[1] === target[1])
          case '~':
            return diff >= 0 && actual[0] === target[0] && actual[1] === target[1]
          default:
            return (
              actual[0] === target[0] &&
              (match[3] === undefined || actual[1] === target[1]) &&
              (match[4] === undefined || actual[2] === target[2])
            )
        }
      })
    )
  })
}

export async function verifyManagerArchive(
  bytes: Buffer,
  destination: string,
  version: string,
): Promise<string> {
  if (existsSync(destination)) throw new Error('更新任务的隔离目录已经存在，拒绝覆盖')
  mkdirSync(destination, { recursive: true, mode: 0o700 })
  unpackArchive(bytes, destination)
  const root = join(destination, 'package')
  const manifestPath = join(root, 'package.json')
  if (!existsSync(manifestPath)) throw new Error('Release 构建包缺少 package.json')
  const pkg = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (pkg.name !== 'dsh-superagent-manager' || pkg.version !== version)
    throw new Error('Release 构建包名称或版本与所选版本不符')
  if (pkg.managerUpdateProtocol !== 1)
    throw new Error('该 Release 不支持管理台自更新，请选择支持自更新的较新版本')
  if (typeof pkg.engines?.node !== 'string' || !nodeCompatible(pkg.engines.node))
    throw new Error(`当前 Node.js ${process.versions.node} 不符合该版本要求`)
  const required = [
    'dist/server/cli.mjs',
    'dist/server/index.mjs',
    'dist/web/index.html',
    'scripts/init.sh',
    'scripts/gen-shims.sh',
    'templates/bin/dsh',
    'templates/bin/prepare-profile-workspace',
    'templates/bin/new-project',
    'templates/bin/configure-project.py',
  ]
  const requireFile = (file: string) => {
    if (!existsSync(file) || !lstatSync(file).isFile() || lstatSync(file).size === 0)
      throw new Error(`Release 构建包缺少完整文件：${relative(root, file)}`)
  }
  for (const file of required) requireFile(join(root, file))
  const web = join(root, 'dist', 'web')
  const html = readFileSync(join(web, 'index.html'), 'utf8')
  const assets = [...html.matchAll(/(?:src|href)=["']([^"']+\.(?:m?js|css)(?:\?[^"']*)?)["']/g)].map(
    (match) => match[1],
  )
  if (!assets.some((asset) => /\.m?js(?:\?|$)/.test(asset))) throw new Error('Release 构建包缺少前端入口')
  for (const asset of assets) {
    if (/^(?:[a-z]+:|\/\/)/i.test(asset)) throw new Error('Release 前端入口必须引用包内资源')
    const target = resolve(web, asset.replace(/^\//, '').split('?')[0])
    const rel = relative(web, target)
    if (rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('Release 前端资源路径越界')
    requireFile(target)
  }
  for (const entry of readdirSync(join(root, 'dist', 'server'))) {
    if (!entry.endsWith('.mjs')) continue
    const file = join(root, 'dist', 'server', entry)
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(/(?:from\s*|import\s*(?:\(\s*)?)["'](\.[^"']+)["']/g)) {
      const target = resolve(dirname(file), match[1])
      const rel = relative(root, target)
      if (rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('Release 服务端模块路径越界')
      requireFile(target)
    }
  }
  try {
    await exec(process.execPath, ['--check', join(root, 'dist/server/index.mjs')], {
      timeout: 15_000,
      windowsHide: true,
    })
    await exec(process.execPath, [join(root, 'dist/server/cli.mjs'), '--help'], {
      timeout: 20_000,
      windowsHide: true,
    })
  } catch {
    throw new Error('Release 构建包的命令入口或服务端预检查失败，保留当前管理台版本')
  }
  return root
}
