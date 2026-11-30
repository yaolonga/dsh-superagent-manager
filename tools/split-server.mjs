#!/usr/bin/env node
/**
 * Splits server.mjs into src/core.mjs (domain + helpers) and a thin HTTP layer.
 *
 * Mechanical: slices exact line ranges and generates the import/export lists from the
 * declarations it finds. A failed syntax check restores the backup, so a bad split
 * cannot leave the app broken.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = '/mnt/h/projects/AI/dsh-profile-manager'
const FILE = join(ROOT, 'server.mjs')
const BACKUP = '/tmp/server.mjs.presplit'
const CORE = join(ROOT, 'src', 'core.mjs')

const lines = readFileSync(FILE, 'utf8').split('\n')
const at = line => lines[line - 1]

// Boundaries confirmed by inspection: 27..561 is domain code, 562.. is HTTP.
const HEADER_END = 26
const CORE_FROM = 27
const CORE_TO = 561
const HTTP_FROM = 562

const header = lines.slice(0, HEADER_END).join('\n')
const coreBody = lines.slice(CORE_FROM - 1, CORE_TO).join('\n')
const httpBody = lines.slice(HTTP_FROM - 1).join('\n')

// Collect top-level declarations to export.
const names = []
for (const line of coreBody.split('\n')) {
  const match = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^const\s+([A-Za-z_$][\w$]*)\s*=/.exec(line)
  if (match) names.push(match[1] ?? match[2])
}
const unique = [...new Set(names)]

const coreImports = `import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runChecks, runProfileChecks } from '../checks.mjs'
import { extractArchive } from '../archive.mjs'
import {
  DEFAULT_MARKET_INDEX, catalogPath, downloadPlugins, envHasKey, listDownloaded, readCatalog, readProviders,
  removeDownloaded, removeProvider, saveProvider, searchMarket, setMarketIndexes, setProviderKey,
  storePath, specName, validateSpec, writeProfileModel,
} from '../catalog.mjs'
import { layout, resolveRoot } from '../config.mjs'
`

const core = `${coreImports}\nexport {\n${unique.map(name => `  ${name},`).join('\n')}\n}\n\n${coreBody}\n`

const http = `import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
${unique.map(name => `  ${name},`).join('\n')}
} from './src/core.mjs'

${httpBody}\n`

copyFileSync(FILE, BACKUP)
writeFileSync(CORE, core)
writeFileSync(FILE, http)

const node = process.env.NODE_BIN
  ?? join(process.env.HOME ?? '', '.dsh-super-agent-manager/toolchain/node/bin/node')
const check = file => {
  try {
    execFileSync(node, ['--check', file], { stdio: 'pipe' })
    return true
  } catch (error) {
    console.error(String(error.stderr ?? error).slice(0, 800))
    return false
  }
}

const coreOk = check(CORE)
const serverOk = check(FILE)
console.log(`core.mjs: ${coreOk ? 'ok' : 'FAIL'}  server.mjs: ${serverOk ? 'ok' : 'FAIL'}`)
console.log(`server.mjs ${lines.length} → ${http.split('\n').length} 行；core.mjs ${core.split('\n').length} 行，导出 ${unique.length} 个符号`)

if (!coreOk || !serverOk) {
  copyFileSync(BACKUP, FILE)
  console.error('已回滚 server.mjs（split 失败）')
  process.exit(1)
}
