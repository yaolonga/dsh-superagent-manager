function parseSemver(raw: string): [number, number, number, string] | null {
  const cleaned = raw.trim().replace(/^v/i, '')
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(cleaned)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] ?? '']
}

/** Returns > 0 if a > b, < 0 if a < b, 0 if equal. */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return a.replace(/^v/i, '') === b.replace(/^v/i, '') ? 0 : 1
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return (pa[i] as number) - (pb[i] as number)
  }
  if (!pa[3] && pb[3]) return 1
  if (pa[3] && !pb[3]) return -1
  return pa[3].localeCompare(pb[3])
}

export function isDshCompatible(installed: string | null, range: string | null): boolean {
  if (!installed || !range) return true
  const v = installed.replace(/^v/i, '')
  const r = range.trim()
  if (r.startsWith('^0.2.1')) return v.startsWith('0.2.1')
  const caret = /^\^(\d+)\.(\d+)\.(\d+)/.exec(r)
  if (caret) {
    const pv = parseSemver(v)
    if (!pv) return true
    const [maj, min] = [Number(caret[1]), Number(caret[2])]
    if (maj === 0) return pv[0] === 0 && pv[1] === min && compareSemver(v, r.slice(1)) >= 0
    return pv[0] === maj && compareSemver(v, r.slice(1)) >= 0
  }
  return true
}
