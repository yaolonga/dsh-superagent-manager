// Final pass: server.mjs must use PATHS for every directory it touches.
import { readFileSync, writeFileSync } from 'node:fs'

const file = 'server.mjs'
let text = readFileSync(file, 'utf8')
const pairs = [
  [`const path = join(RUNTIME, 'env.local')`, `const path = PATHS.envFile`],
  [`  const installed = ['node', 'dsh', 'gh', 'lark-cli'].map(bin => ({ bin, ok: existsSync(join(RUNTIME, bin)) || existsSync(join(RUNTIME, 'node', 'bin', bin)) }))`,
   `  const installed = ['node', 'dsh', 'gh', 'lark-cli'].map(bin => ({ bin, ok: existsSync(join(PATHS.bin, bin)) || existsSync(join(PATHS.node, 'bin', bin)) }))`],
  [`{ id: 'node', title: '运行时（node / pnpm / dsh / gh）', done: existsSync(join(RUNTIME, 'cli', 'bin', 'dsh')), hint: '运行 bin/bootstrap 安装到独立目录，不污染系统' }`,
   `{ id: 'node', title: '运行时（node / pnpm / dsh / gh）', done: existsSync(join(PATHS.dsh, 'bin', 'dsh')), hint: '运行 bin/init 安装到 toolchain/，不污染系统' }`],
  [`{ id: 'lark', title: '飞书 CLI（可选）', done: existsSync(join(RUNTIME, 'lark', 'bin', 'lark-cli')), hint: '只有启用飞书来源才需要' }`,
   `{ id: 'lark', title: '飞书 CLI（可选）', done: existsSync(join(PATHS.lark, 'bin', 'lark-cli')), hint: '只有启用飞书来源才需要' }`],
  [`  const dest = join(RUNTIME, 'plugin-store', 'vendor', safe.replace(/\\.(zip|tar\\.gz|tgz)$/i, ''))`,
   `  const dest = join(PATHS.pluginStore, 'vendor', safe.replace(/\\.(zip|tar\\.gz|tgz)$/i, ''))`],
  [`  const result = await run(join(RUNTIME, 'bin', 'new-project'), [name, String(port), repo, branch], 15 * 60_000, {`,
   `  const result = await run(join(PATHS.bin, 'new-project'), [name, String(port), repo, branch], 15 * 60_000, {`],
  [`        join(RUNTIME, 'source', 'scripts', 'dsh-superagent'),`,
   `        join(PATHS.root, 'bundles', 'dsh-superagent', 'scripts', 'dsh-superagent'),`],
  [`  const result = await run(join(RUNTIME, 'cli', 'bin', 'dsh'),`,
   `  const result = await run(join(PATHS.dsh, 'bin', 'dsh'),`],
  [`  const archive = join(RUNTIME, '_archive', 'removed-profiles', \`\${name}-\${stamp}\`)`,
   `  const archive = join(PATHS.archive, \`\${name}-\${stamp}\`)`],
  [`  for (const wrapper of [join(RUNTIME, 'bin', \`superagent-cli-\${name}\`), join(RUNTIME, 'bin', \`superagent-service-\${name}\`)]) {`,
   `  for (const wrapper of [join(PATHS.bin, \`superagent-cli-\${name}\`), join(PATHS.bin, \`superagent-service-\${name}\`)]) {`],
]
let applied = 0
for (const [from, to] of pairs) {
  if (!text.includes(from)) { console.error(`MISS: ${from.slice(0, 70)}`); continue }
  text = text.replace(from, to)
  applied++
}
writeFileSync(file, text)
console.log(`server.mjs: ${applied}/${pairs.length}`)
