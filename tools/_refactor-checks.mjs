// checks.mjs: derive every path from layout(root) as well.
import { readFileSync, writeFileSync } from 'node:fs'

const file = 'checks.mjs'
let text = readFileSync(file, 'utf8')
const pairs = [
  [`    DSH_HOME: join(runtime, 'dsh-home'),`, `    DSH_HOME: layout(runtime).dshHome,`],
  [`  const logs = join(runtime, 'source', '.artifacts')`, `  const logs = join(layout(runtime).root, 'logs')`],
  [`  const profilesDir = join(runtime, 'dsh-home', 'profiles')`,
   `  const paths = layout(runtime)\n  const profilesDir = join(paths.dshHome, 'profiles')`],
  [`  const projectsDir = join(runtime, 'projects')`, `  const projectsDir = paths.projects`],
  [`  const nodeVersion = (await exec(join(runtime, 'node', 'bin', 'node'), ['--version'], env)).stdout`,
   `  const nodeVersion = (await exec(join(paths.node, 'bin', 'node'), ['--version'], env)).stdout`],
  [`  const dshVersion = (await exec(join(runtime, 'cli', 'bin', 'dsh'), ['--version'], env)).stdout.split('\\n').pop()`,
   `  const dshVersion = (await exec(join(paths.dsh, 'bin', 'dsh'), ['--version'], env)).stdout.split('\\n').pop()`],
  [`  const engines = readJson(join(runtime, 'source', 'package.json'))?.engines?.dsh`,
   `  const engines = readJson(join(paths.root, 'bundles', 'dsh-superagent', 'package.json'))?.engines?.dsh`],
  [`  const ghVersion = (await exec(join(runtime, 'gh', 'bin', 'gh'), ['--version'], env)).stdout.split('\\n')[0]`,
   `  const ghVersion = (await exec(join(paths.gh, 'bin', 'gh'), ['--version'], env)).stdout.split('\\n')[0]`],
  [`  const larkPath = join(runtime, 'lark', 'bin', 'lark-cli')`,
   `  const larkPath = join(paths.lark, 'bin', 'lark-cli')`],
  [`  const auth = await exec(join(runtime, 'bin', 'gh-agent'), ['auth', 'status'], env)`,
   `  const auth = await exec(join(paths.bin, 'gh-agent'), ['auth', 'status'], env)`],
  [`  const modelsPath = join(runtime, 'models.patch.yml')`, `  const modelsPath = paths.modelsFile`],
  [`    const envFile = join(runtime, 'env.local')`, `    const envFile = paths.envFile`],
  [`        const access = await exec(join(runtime, 'bin', 'gh-agent'),`,
   `        const access = await exec(join(paths.bin, 'gh-agent'),`],
]
let applied = 0
for (const [from, to] of pairs) {
  if (!text.includes(from)) { console.error(`MISS: ${from.slice(0, 60)}`); continue }
  text = text.replace(from, to)
  applied++
}
writeFileSync(file, text)
console.log(`checks.mjs: ${applied}/${pairs.length}`)
