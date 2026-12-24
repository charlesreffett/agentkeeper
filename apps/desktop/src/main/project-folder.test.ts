import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkProjectFolder, requireProjectFolder } from './project-folder'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

function home(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ak-folder-')))
  dirs.push(dir)
  fs.mkdirSync(path.join(dir, 'src', 'demo'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'notes.txt'), '')
  return dir
}

describe('checkProjectFolder', () => {
  it('accepts a folder and normalizes the path', async () => {
    const h = home()
    expect(await checkProjectFolder(`  ${h}/src/./demo/ `, h)).toEqual({ ok: true, path: path.join(h, 'src', 'demo') })
  })

  it("expands ~ to the runtime account's home", async () => {
    const h = home()
    expect(await checkProjectFolder('~/src/demo', h)).toEqual({ ok: true, path: path.join(h, 'src', 'demo') })
    expect(await checkProjectFolder('~', h)).toEqual({ ok: true, path: h })
  })

  it('rejects empty, relative, missing, and file paths with a message', async () => {
    const h = home()
    const empty = await checkProjectFolder('  ', h)
    const relative = await checkProjectFolder('src/demo', h)
    const missing = await checkProjectFolder(path.join(h, 'nope'), h)
    const file = await checkProjectFolder(path.join(h, 'notes.txt'), h)
    for (const check of [empty, relative, missing, file]) {
      expect(check.ok).toBe(false)
      if (!check.ok) expect(check.error).toBeTruthy()
    }
    if (!missing.ok) expect(missing.error).toContain(path.join(h, 'nope'))
    if (!file.ok) expect(file.error).toContain('notes.txt')
  })

  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)('rejects a folder this account cannot enter', async () => {
    const h = home()
    const locked = path.join(h, 'locked')
    fs.mkdirSync(locked, { mode: 0o600 })
    try {
      expect((await checkProjectFolder(locked, h)).ok).toBe(false)
    } finally {
      fs.chmodSync(locked, 0o700)
    }
  })

  it('requireProjectFolder throws the check message', async () => {
    await expect(requireProjectFolder('relative/path')).rejects.toThrow(/relative\/path/)
  })
})
