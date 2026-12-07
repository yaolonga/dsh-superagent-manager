import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export const MAX_MANAGER_ARCHIVE = 64 * 1024 * 1024
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const STABLE_TAG = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

interface ReleaseAsset {
  name: string
  size: number
  browser_download_url: string
  digest?: string | null
}

export interface ManagerReleaseArchive {
  bytes: Buffer
  filename: string
  version: string
  sha256: string
}

export function validateManagerTarget(repo: string, tag: string): string {
  if (!REPO.test(repo) || repo.split('/').some((part) => part === '.' || part === '..'))
    throw new Error('管理台更新源格式应为 owner/repo')
  if (!STABLE_TAG.test(tag)) throw new Error('管理台只能安装正式语义版本的 Release 标签，例如 v0.3.1')
  return tag.replace(/^v/, '')
}

function assertAssetUrl(url: string, repo: string, tag: string, filename: string) {
  const target = new URL(url)
  const expected = `/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(filename)}`
  if (
    target.protocol !== 'https:' ||
    target.hostname !== 'github.com' ||
    target.pathname !== expected ||
    target.username ||
    target.password ||
    target.search ||
    target.hash
  ) {
    throw new Error('Release 构建包下载地址不属于所选仓库和版本')
  }
}

export interface BoundedDownloadOptions {
  headers?: Record<string, string>
  allowHttpLoopback?: boolean
  unavailableMessage?: string
}

function isLoopback(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return (
    host === 'localhost' ||
    (isIP(host) === 6 && host === '::1') ||
    (isIP(host) === 4 && Number(host.split('.')[0]) === 127)
  )
}

function validateDownloadUrl(value: string, allowHttpLoopback: boolean): URL {
  const target = new URL(value)
  const allowedProtocol =
    target.protocol === 'https:' ||
    (allowHttpLoopback && target.protocol === 'http:' && isLoopback(target.hostname))
  if (!allowedProtocol || target.username || target.password || target.hash)
    throw new Error('下载地址必须使用安全的 HTTPS 地址')
  return target
}

async function fetchBytes(url: string, maxBytes: number, options: BoundedDownloadOptions): Promise<Buffer> {
  let target = validateDownloadUrl(url, options.allowHttpLoopback ?? false)
  const signal = AbortSignal.timeout(90_000)
  for (let redirects = 0; ; redirects++) {
    const response = await fetch(target.href, {
      headers: { 'User-Agent': 'dsh-superagent-manager', ...options.headers },
      signal,
      redirect: 'manual',
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (redirects >= 5) throw new Error('下载重定向次数超过上限')
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => {})
      if (!location) throw new Error('下载重定向缺少目标地址')
      try {
        target = validateDownloadUrl(new URL(location, target).href, options.allowHttpLoopback ?? false)
      } catch {
        throw new Error('下载重定向必须使用安全的 HTTPS 地址')
      }
      continue
    }
    if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）`)
    const length = response.headers.get('content-length')
    if (length && Number(length) > maxBytes) throw new Error('下载内容超过大小上限')
    if (!response.body) throw new Error('下载内容为空')
    const reader = response.body.getReader()
    const parts: Buffer[] = []
    let size = 0
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        size += part.value.length
        if (size > maxBytes) throw new Error('下载内容超过大小上限')
        parts.push(Buffer.from(part.value))
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
    return Buffer.concat(parts)
  }
}

export async function downloadManagerBytes(
  url: string,
  maxBytes: number,
  proxy?: string,
  options: BoundedDownloadOptions = {},
): Promise<Buffer> {
  const initial = validateDownloadUrl(url, options.allowHttpLoopback ?? false)
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new Error('下载大小上限不合法')
  if (proxy && !/^(https?|socks5h?):\/\/[^\s]+$/i.test(proxy)) throw new Error('管理台更新代理地址格式不合法')
  if (!proxy) {
    try {
      return await fetchBytes(initial.href, maxBytes, options)
    } catch (error: any) {
      // HTTP / 体积校验失败不通过另一个传输绕过；只对网络不可用使用本机 curl。
      if (/HTTP |大小上限|内容为空|重定向|安全的 HTTPS|下载大小上限/.test(String(error?.message))) throw error
    }
  }
  try {
    const protocols = initial.protocol === 'http:' ? 'https,http' : 'https'
    const args = [
      '--fail',
      '--silent',
      '--show-error',
      '--location',
      '--max-redirs',
      '5',
      '--proto',
      `=${protocols}`,
      '--proto-redir',
      '=https',
      '--max-time',
      '120',
      '--max-filesize',
      String(maxBytes),
      '--header',
      'User-Agent: dsh-superagent-manager',
    ]
    if (options.headers) {
      for (const [name, value] of Object.entries(options.headers)) args.push('--header', `${name}: ${value}`)
    }
    if (proxy) args.push('--proxy', proxy)
    args.push(initial.href)
    const result = await exec(process.platform === 'win32' ? 'curl.exe' : 'curl', args, {
      encoding: 'buffer',
      timeout: 125_000,
      maxBuffer: maxBytes + 1024,
      windowsHide: true,
    })
    if (result.stdout.length > maxBytes) throw new Error('too large')
    return result.stdout
  } catch {
    throw new Error(options.unavailableMessage ?? '无法下载更新文件，请检查宿主机网络、curl 和代理设置')
  }
}

export async function downloadManagerRelease(
  repo: string,
  tag: string,
  proxy?: string,
): Promise<ManagerReleaseArchive> {
  const version = validateManagerTarget(repo, tag)
  const raw = await downloadManagerBytes(
    `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
    2 * 1024 * 1024,
    proxy,
    {
      headers: { Accept: 'application/vnd.github+json' },
      unavailableMessage: '无法下载正式 Release，请检查宿主机网络、curl 和代理设置',
    },
  )
  let release: { tag_name: string; draft: boolean; prerelease: boolean; assets: ReleaseAsset[] }
  try {
    release = JSON.parse(raw.toString('utf8'))
  } catch {
    throw new Error('正式 Release 元数据无效')
  }
  if (
    release.tag_name !== tag ||
    release.draft !== false ||
    release.prerelease !== false ||
    !Array.isArray(release.assets)
  ) {
    throw new Error('所选版本不是已发布的正式 Release')
  }
  const filename = `dsh-superagent-manager-${version}.tgz`
  const assets = release.assets.filter((item) => item.name === filename)
  if (assets.length !== 1) throw new Error(`该 Release 未提供唯一构建包 ${filename}，请等待完整发布`)
  const asset = assets[0]
  if (!Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > MAX_MANAGER_ARCHIVE)
    throw new Error('Release 构建包大小不合法或超过 64 MiB')
  assertAssetUrl(asset.browser_download_url, repo, tag, filename)
  let expected = /^sha256:([a-f\d]{64})$/i.exec(asset.digest ?? '')?.[1]?.toLowerCase()
  if (!expected) {
    const sums = release.assets.filter((item) => item.name === 'SHA256SUMS.txt')
    if (
      sums.length !== 1 ||
      !Number.isSafeInteger(sums[0].size) ||
      sums[0].size <= 0 ||
      sums[0].size > 64 * 1024
    )
      throw new Error('该 Release 缺少 SHA256 校验信息，拒绝自动更新')
    assertAssetUrl(sums[0].browser_download_url, repo, tag, 'SHA256SUMS.txt')
    const checksumText = (await downloadManagerBytes(sums[0].browser_download_url, 64 * 1024, proxy))
      .toString('utf8')
      .replace(/^\uFEFF/, '')
    const values = checksumText
      .split(/\r?\n/)
      .map((line) => /^([a-f\d]{64})\s+\*?(.+?)\s*$/i.exec(line))
      .filter((match) => match?.[2] === filename)
    if (values.length !== 1) throw new Error('Release 构建包没有唯一 SHA256 校验记录')
    expected = values[0]![1].toLowerCase()
  }
  const bytes = await downloadManagerBytes(asset.browser_download_url, MAX_MANAGER_ARCHIVE, proxy, {
    unavailableMessage: '无法下载正式 Release，请检查宿主机网络、curl 和代理设置',
  })
  if (bytes.length !== asset.size) throw new Error('Release 构建包下载不完整，文件大小与元数据不符')
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== expected) throw new Error('Release 构建包 SHA256 校验失败，保留当前管理台版本')
  return { bytes, filename, version, sha256: actual }
}
