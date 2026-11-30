// Syntax-checks the inline UI script without executing it.
// Run: node check-ui-syntax.mjs
import { readFileSync } from 'node:fs'
import { compileFunction } from 'node:vm'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const html = readFileSync(join(here, 'public', 'index.html'), 'utf8')
const match = /<script>([\s\S]*?)<\/script>/.exec(html)
if (!match) {
  console.error('no inline <script> block found')
  process.exit(1)
}
const code = match[1]
try {
  compileFunction(code, ['none'])
  console.log(`inline script OK (${code.length} chars)`)
} catch (error) {
  console.error('syntax error:', error.message)
  process.exit(1)
}
