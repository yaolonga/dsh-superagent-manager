// Deterministic path refactor: every module now derives paths from layout(root)
// instead of concatenating them relative to the old flat runtime directory.
import { readFileSync, writeFileSync } from 'node:fs'

const edits = {
  'catalog.mjs': [
    [`import { dirname, join } from 'node:path'`,
     `import { dirname, join } from 'node:path'\nimport { layout } from './config.mjs'`],

    [`export const catalogPath = runtime => join(runtime, 'manager', 'catalog.json')
export const storePath = runtime => join(runtime, 'plugin-store')`,
     `export const catalogPath = root => layout(root).catalogFile
export const storePath = root => layout(root).pluginStore`],

    [`const runtimeEnv = runtime => ({ PATH: \`\${join(runtime, 'node', 'bin')}:\${process.env.PATH ?? ''}\` })`,
     `const runtimeEnv = root => ({ PATH: \`\${join(layout(root).node, 'bin')}:\${process.env.PATH ?? ''}\` })`],

    [`  const npm = join(runtime, 'node', 'bin', 'npm')`,
     `  const npm = join(layout(runtime).node, 'bin', 'npm')`],

    [`  const node = join(runtime, 'node', 'bin', 'node')
  const pnpm = join(runtime, 'cli', 'lib', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
  const added = await run(node, [pnpm, 'add', '--dir', dir, ...validated.map(item => item.spec)], runtime, 15 * 60_000, runtimeEnv(runtime))`,
     `  const node = join(layout(runtime).node, 'bin', 'node')
  const pnpm = join(layout(runtime).dsh, 'lib', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
  const added = await run(node, [pnpm, 'add', '--dir', dir, ...validated.map(item => item.spec)], runtime, 15 * 60_000, runtimeEnv(runtime))`],

    [`  const node = join(runtime, 'node', 'bin', 'node')
  const pnpm = join(runtime, 'cli', 'lib', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
  await run(node, [pnpm, 'remove', '--dir', dir, name], runtime, 180_000, runtimeEnv(runtime))`,
     `  const node = join(layout(runtime).node, 'bin', 'node')
  const pnpm = join(layout(runtime).dsh, 'lib', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
  await run(node, [pnpm, 'remove', '--dir', dir, name], runtime, 180_000, runtimeEnv(runtime))`],

    [`  const path = join(runtime, 'models.patch.yml')
  if (!existsSync(path)) return { default: null, providers: [] }`,
     `  const path = layout(runtime).modelsFile
  if (!existsSync(path)) return { default: null, providers: [] }`],

    [`export function saveProvider(runtime, provider) {
  const path = join(runtime, 'models.patch.yml')`,
     `export function saveProvider(runtime, provider) {
  const path = layout(runtime).modelsFile`],

    [`export function removeProvider(runtime, name) {
  const path = join(runtime, 'models.patch.yml')`,
     `export function removeProvider(runtime, name) {
  const path = layout(runtime).modelsFile`],

    [`  const path = join(runtime, 'env.local')
  if (!existsSync(path)) return false`,
     `  const path = layout(runtime).envFile
  if (!existsSync(path)) return false`],

    [`  const path = join(runtime, 'env.local')
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : ''`,
     `  const path = layout(runtime).envFile
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : ''`],

    [`  const path = join(runtime, 'projects', profile, 'machine.patch.yml')`,
     `  const path = join(layout(runtime).projects, profile, 'machine.patch.yml')`],
  ],

  'checks.mjs': [
    [`import { join } from 'node:path'`,
     `import { join } from 'node:path'\nimport { layout } from './config.mjs'`],
  ],

  'server.mjs': [
    [`import { runChecks, runProfileChecks } from './checks.mjs'`,
     `import { runChecks, runProfileChecks } from './checks.mjs'\nimport { layout, resolveRoot } from './config.mjs'`],

    [`const HERE = dirname(fileURLToPath(import.meta.url))
const RUNTIME = process.env.DSH_SA_BASE || '/home/yaolong/.local/share/dsh-superagent-prototype'
const DSH_HOME = join(RUNTIME, 'dsh-home')
const PROFILES = join(DSH_HOME, 'profiles')
const PROJECTS = join(RUNTIME, 'projects')`,
     `const HERE = dirname(fileURLToPath(import.meta.url))
const RUNTIME = process.env.DSH_SA_BASE || resolveRoot()
const PATHS = layout(RUNTIME)
const DSH_HOME = PATHS.dshHome
const PROFILES = join(DSH_HOME, 'profiles')
const PROJECTS = PATHS.projects`],

    [`const LOGS = join(RUNTIME, 'source', '.artifacts')`,
     `const LOGS = join(RUNTIME, 'logs')`],

    [`const MODELS = join(RUNTIME, 'models.patch.yml')`,
     `const MODELS = PATHS.modelsFile`],
  ],
}

for (const [file, pairs] of Object.entries(edits)) {
  let text = readFileSync(file, 'utf8')
  let applied = 0
  for (const [from, to] of pairs) {
    if (!text.includes(from)) {
      console.error(`MISS ${file}: ${from.slice(0, 70).replace(/\n/g, '\\n')}`)
      continue
    }
    text = text.replace(from, to)
    applied++
  }
  writeFileSync(file, text)
  console.log(`${file}: ${applied}/${pairs.length} 处已替换`)
}
