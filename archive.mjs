/**
 * Pure-Node archive extraction for uploaded plugins.
 *
 * No external binaries: `node:zlib` covers both container formats we accept.
 *   - .tar.gz / .tgz : gunzip, then walk 512-byte ustar headers
 *   - .zip           : read the central directory, inflate each entry
 *
 * Every entry path is checked against traversal, entry count and total size are
 * capped, and symlinks/links are skipped rather than materialized.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { gunzipSync, inflateRawSync } from 'node:zlib'

const MAX_ENTRIES = 20_000
const MAX_TOTAL_BYTES = 512 * 1024 * 1024

/** Resolves an archive entry to a safe absolute path inside `dest`. */
function safeJoin(dest, name) {
  const cleaned = String(name).replace(/\\/g, '/').replace(/^\/+/, '')
  if (!cleaned || cleaned.endsWith('/')) return undefined
  const base = resolve(dest)
  const target = resolve(base, cleaned)
  if (!target.startsWith(base + sep)) throw new Error(`压缩包里有越界路径：${name}`)
  return target
}

function writeEntry(dest, name, data, stats) {
  const target = safeJoin(dest, name)
  if (!target) return
  stats.total += data.length
  if (stats.total > MAX_TOTAL_BYTES) throw new Error('解压后体积超过上限（512MB）')
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, data)
  stats.files++
}

/* ---------- tar ---------- */

const readString = (buffer, offset, length) => {
  const slice = buffer.subarray(offset, offset + length)
  const end = slice.indexOf(0)
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8')
}
const readOctal = (buffer, offset, length) => {
  const text = readString(buffer, offset, length).trim()
  return text ? parseInt(text, 8) : 0
}

function extractTar(buffer, dest, stats) {
  let offset = 0
  let pendingName
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512)
    if (header.every(byte => byte === 0)) break
    const type = String.fromCharCode(header[156] || 48)
    const size = readOctal(header, 124, 12)
    const prefix = readString(header, 345, 155)
    const name = prefix ? `${prefix}/${readString(header, 0, 100)}` : readString(header, 0, 100)
    const dataStart = offset + 512
    const dataEnd = dataStart + size
    const data = buffer.subarray(dataStart, dataEnd)

    if (type === 'L') pendingName = readString(data, 0, data.length) // GNU long name
    else if (type === 'x' || type === 'g') { /* pax / global header: skip */ }
    else if (type === '0' || type === '\0' || type === '7') {
      writeEntry(dest, pendingName ?? name, Buffer.from(data), stats)
      pendingName = undefined
      if (stats.files > MAX_ENTRIES) throw new Error('压缩包内文件数超过上限')
    }
    offset = dataStart + Math.ceil(size / 512) * 512
  }
}

/* ---------- zip ---------- */

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50

function findEndOfCentralDirectory(buffer) {
  const min = Math.max(0, buffer.length - 65_557)
  for (let index = buffer.length - 22; index >= min; index--) {
    if (buffer.readUInt32LE(index) === EOCD) return index
  }
  return -1
}

function extractZip(buffer, dest, stats) {
  const eocd = findEndOfCentralDirectory(buffer)
  if (eocd < 0) throw new Error('不是有效的 zip 文件（找不到中央目录）')
  const total = buffer.readUInt16LE(eocd + 10)
  const directoryOffset = buffer.readUInt32LE(eocd + 16)
  if (total > MAX_ENTRIES) throw new Error('压缩包内文件数超过上限')

  let cursor = directoryOffset
  for (let index = 0; index < total; index++) {
    if (buffer.readUInt32LE(cursor) !== CENTRAL) break
    const method = buffer.readUInt16LE(cursor + 10)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    cursor += 46 + nameLength + extraLength + commentLength

    if (name.endsWith('/')) continue
    if (buffer.readUInt32LE(localOffset) !== LOCAL) throw new Error(`zip 条目头损坏：${name}`)
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const raw = buffer.subarray(dataStart, dataStart + compressedSize)

    let content
    if (method === 0) content = Buffer.from(raw)
    else if (method === 8) {
      const remaining = MAX_TOTAL_BYTES - stats.total
      if (remaining <= 0) throw new Error('解压后体积超过上限（512MB）')
      content = inflateRawSync(raw, { maxOutputLength: remaining })
    }
    else throw new Error(`不支持的 zip 压缩方式 ${method}：${name}`)

    if (uncompressedSize && content.length !== uncompressedSize) {
      throw new Error(`zip 条目解压后大小不符：${name}`)
    }
    writeEntry(dest, name, content, stats)
  }
}

/* ---------- entry point ---------- */

/**
 * Extracts an uploaded archive into `dest`.
 * @param buffer raw bytes of the upload
 * @param filename original name, used only to report the detected format
 * @param dest absolute directory to extract into
 */
export function extractArchive(buffer, filename, dest) {
  if (!buffer?.length) throw new Error('没有收到文件内容')
  mkdirSync(dest, { recursive: true })
  const stats = { files: 0, total: 0 }

  const isGzip = buffer.length > 2 && buffer[0] === 0x1f && buffer[1] === 0x8b
  const isZip = buffer.length > 4 && buffer.readUInt32LE(0) === 0x04034b50

  if (isZip) extractZip(buffer, dest, stats)
  else if (isGzip) extractTar(gunzipSync(buffer, { maxOutputLength: MAX_TOTAL_BYTES }), dest, stats)
  else throw new Error('只支持 .zip 与 .tar.gz/.tgz（其他格式请先打包）')

  if (!stats.files) throw new Error('压缩包里没有文件')
  const manifest = existsSync(join(dest, 'package.json'))
  return { format: isZip ? 'zip' : 'tar.gz', files: stats.files, bytes: stats.total, rootManifest: manifest, name: filename }
}
