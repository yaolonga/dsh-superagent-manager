// Removes duplicated config.mjs imports (the refactor ran twice) and fixes the last path.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const here = import.meta.dirname
for (const name of ['server.mjs', 'catalog.mjs', 'checks.mjs']) {
  const file = join(here, name)
  const lines = readFileSync(file, 'utf8').split('\n')
  const seen = new Set()
  const out = []
  let dropped = 0
  for (const line of lines) {
    const key = line.trim()
    if (key.startsWith('import') && key.includes('./config.mjs')) {
      if (seen.has(key)) { dropped++; continue }
      seen.add(key)
    }
    if (key.includes("join(RUNTIME, 'source', 'scripts', 'dsh-superagent')")) {
      out.push(key.replace("join(RUNTIME, 'source', 'scripts', 'dsh-superagent')",
        "join(PATHS.root, 'bundles', 'dsh-superagent', 'scripts', 'dsh-superagent')").replace(/^/, '    '))
      continue
    }
    out.push(line)
  }
  writeFileSync(file, out.join('\n'))
  console.log(`${file}: 去掉重复 import ${dropped} 行`)
}
