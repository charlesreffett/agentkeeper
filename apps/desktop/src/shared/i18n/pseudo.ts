const ACCENTED: Record<string, string> = {
  a: 'å', b: 'ƀ', c: 'ç', d: 'ð', e: 'é', f: 'ƒ', g: 'ĝ', h: 'ĥ', i: 'î', j: 'ĵ', k: 'ķ', l: 'ļ', m: 'ɱ',
  n: 'ñ', o: 'ö', p: 'þ', q: 'ǫ', r: 'ŕ', s: 'š', t: 'ţ', u: 'û', v: 'ṽ', w: 'ŵ', x: 'ẋ', y: 'ý', z: 'ž',
  A: 'Å', B: 'Ɓ', C: 'Ç', D: 'Ð', E: 'É', F: 'Ƒ', G: 'Ĝ', H: 'Ĥ', I: 'Î', J: 'Ĵ', K: 'Ķ', L: 'Ļ', M: 'Ṁ',
  N: 'Ñ', O: 'Ö', P: 'Þ', Q: 'Ǫ', R: 'Ŕ', S: 'Š', T: 'Ţ', U: 'Û', V: 'Ṽ', W: 'Ŵ', X: 'Ẋ', Y: 'Ý', Z: 'Ž',
}

// Placeholders, quoted literals, and linked messages must survive untouched.
const PROTECTED = /(\{[^{}]*\}|@(?:\.\w+)?:(?:\([^)]*\)|[\w.-]+))/g

function pseudoBranch(branch: string): string {
  const leading = branch.match(/^\s*/)?.[0] ?? ''
  const trailing = branch.match(/\s*$/)?.[0] ?? ''
  const core = branch.trim()
  if (!core) return branch
  let letters = 0
  const accented = core
    .split(PROTECTED)
    .map((part, index) => {
      if (index % 2 === 1) return part
      return part.replace(/[A-Za-z]/g, (ch) => {
        letters++
        return ACCENTED[ch] ?? ch
      })
    })
    .join('')
  // Russian runs ~30% longer than English; pad past that to expose clipping.
  const padding = '·'.repeat(Math.ceil(letters * 0.35))
  return `${leading}⟦${accented}${padding}⟧${trailing}`
}

/** Splits plural branches on `|` outside `{…}`, where `{'|'}` is a literal pipe. */
export function splitBranches(message: string): string[] {
  const branches: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < message.length; i++) {
    const ch = message[i]
    if (ch === '{') depth++
    else if (ch === '}') depth = Math.max(0, depth - 1)
    else if (ch === '|' && depth === 0) {
      branches.push(message.slice(start, i))
      start = i + 1
    }
  }
  branches.push(message.slice(start))
  return branches
}

export function pseudoMessage(message: string): string {
  return splitBranches(message).map(pseudoBranch).join('|')
}

export function pseudoCatalog<T>(catalog: T): T {
  if (typeof catalog === 'string') return pseudoMessage(catalog) as T
  if (Array.isArray(catalog)) return catalog.map(pseudoCatalog) as T
  if (catalog && typeof catalog === 'object') {
    return Object.fromEntries(Object.entries(catalog).map(([k, v]) => [k, pseudoCatalog(v)])) as T
  }
  return catalog
}
