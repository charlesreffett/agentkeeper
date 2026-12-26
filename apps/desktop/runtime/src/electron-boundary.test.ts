import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname)
const ELECTRON = /(?:from\s+|import\s*\(\s*|require\(\s*)['"](electron|electron\/[^'"]*)['"]/

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sources(full)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : []
  })
}

describe('apps/desktop/runtime does not depend on Electron', () => {
  it.each(sources(ROOT).map((file) => path.relative(ROOT, file)))('%s', (file) => {
    expect(fs.readFileSync(path.join(ROOT, file), 'utf8')).not.toMatch(ELECTRON)
  })

  it('declares no Electron dependency', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, '../package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      expect(Object.keys(manifest[field] ?? {}).filter((name) => name.startsWith('electron'))).toEqual([])
    }
  })
})
