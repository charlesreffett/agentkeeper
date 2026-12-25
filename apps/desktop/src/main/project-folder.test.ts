import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { browseFolders, checkProjectFolder, requireProjectFolder } from './project-folder'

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

describe('browseFolders', () => {
  it('lists folders and links to folders, never files, hidden ones last', async () => {
    const h = home()
    for (const name of ['.config', 'b10', 'b2']) fs.mkdirSync(path.join(h, name))
    fs.symlinkSync(path.join(h, 'src'), path.join(h, 'linked'))
    fs.symlinkSync(path.join(h, 'notes.txt'), path.join(h, 'linked-file'))
    fs.symlinkSync(path.join(h, 'gone'), path.join(h, 'broken'))
    const listing = await browseFolders('~', '', h)
    expect(listing).toMatchObject({ ok: true, path: h, parent: path.dirname(h), home: h, truncated: false })
    expect(listing.ok && listing.folders.map((f) => f.name)).toEqual(['b2', 'b10', 'linked', 'src', '.config'])
    expect(await browseFolders('', '', h)).toMatchObject({ ok: true, path: h })
  })

  it('stops at the limit and finds the rest by name', async () => {
    const h = home()
    for (let i = 0; i < 30; i++) fs.mkdirSync(path.join(h, `f${i}`))
    const all = await browseFolders(h, '', h, 10)
    expect(all.ok && [all.folders.length, all.truncated]).toEqual([10, true])
    const some = await browseFolders(h, 'F29', h, 10)
    expect(some.ok && some.folders).toEqual([{ name: 'f29', path: path.join(h, 'f29') }])
  })

  it('has no parent at the root, and keeps one to go back to after an error', async () => {
    const h = home()
    expect(await browseFolders('/', '', h)).toMatchObject({ ok: true, parent: null })
    expect(await browseFolders(path.join(h, 'nope'), '', h)).toMatchObject({ ok: false, parent: h })
    expect(await browseFolders(path.join(h, 'notes.txt'), '', h)).toMatchObject({ ok: false, parent: h })
    expect(await browseFolders('src', '', h)).toMatchObject({ ok: false })
  })

  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')('explains a folder it may not read', async () => {
    const h = home()
    fs.chmodSync(path.join(h, 'src'), 0)
    try {
      expect(await browseFolders(path.join(h, 'src'), '', h)).toMatchObject({ ok: false, parent: h, path: path.join(h, 'src') })
    } finally {
      fs.chmodSync(path.join(h, 'src'), 0o700)
    }
  })
})
