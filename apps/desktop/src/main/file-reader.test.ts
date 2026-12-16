import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileWithin } from './file-reader'

let base: string
let root: string

beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-file-reader-'))
  root = path.join(base, 'project')
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'src', 'a.ts'), 'one\ntwo\n')
  await fs.writeFile(path.join(base, 'secret.txt'), 'secret')
})
afterEach(() => fs.rm(base, { recursive: true, force: true }))

describe('readFileWithin', () => {
  it('reads relative and absolute paths inside the root', async () => {
    const expected = { kind: 'text', text: 'one\ntwo\n', truncated: false }
    expect(await readFileWithin(root, 'src/a.ts')).toEqual(expected)
    expect(await readFileWithin(root, path.join(root, 'src', 'a.ts'))).toEqual(expected)
  })

  it('refuses anything that resolves outside the root', async () => {
    await expect(readFileWithin(root, '../secret.txt')).rejects.toThrow()
    await expect(readFileWithin(root, path.join(base, 'secret.txt'))).rejects.toThrow()
    // A sibling that shares the root's name as a prefix.
    await fs.mkdir(`${root}-other`)
    await fs.writeFile(path.join(`${root}-other`, 'x'), 'x')
    await expect(readFileWithin(root, '../project-other/x')).rejects.toThrow()
  })

  it.skipIf(process.platform === 'win32')('follows symlinks only while they stay inside', async () => {
    await fs.symlink(path.join(base, 'secret.txt'), path.join(root, 'out'))
    await fs.symlink(base, path.join(root, 'up'))
    await fs.symlink(path.join(root, 'src', 'a.ts'), path.join(root, 'in'))
    await fs.symlink(root, path.join(base, 'alias'))
    await expect(readFileWithin(root, 'out')).rejects.toThrow()
    await expect(readFileWithin(root, 'up/secret.txt')).rejects.toThrow()
    expect(await readFileWithin(root, 'in')).toMatchObject({ kind: 'text' })
    expect(await readFileWithin(path.join(base, 'alias'), 'src/a.ts')).toMatchObject({ kind: 'text' })
  })

  it('allows names that only look like a parent folder', async () => {
    await fs.writeFile(path.join(root, '..notes'), 'x')
    expect(await readFileWithin(root, '..notes')).toMatchObject({ kind: 'text', text: 'x' })
  })

  it('reports folders, pipes, and deleted files as missing', async () => {
    expect(await readFileWithin(root, 'src')).toEqual({ kind: 'missing' })
    expect(await readFileWithin(root, 'gone.ts')).toEqual({ kind: 'missing' })
    expect(await readFileWithin(root, 'src/a.ts/b')).toEqual({ kind: 'missing' })
    if (process.platform === 'win32') return
    execFileSync('mkfifo', [path.join(root, 'pipe')])
    expect(await readFileWithin(root, 'pipe')).toEqual({ kind: 'missing' })
  })

  it('detects binary files and cuts long ones at a whole character', async () => {
    await fs.writeFile(path.join(root, 'b'), Buffer.from([1, 0, 2]))
    expect(await readFileWithin(root, 'b')).toEqual({ kind: 'binary' })
    await fs.writeFile(path.join(root, 'empty'), '')
    expect(await readFileWithin(root, 'empty')).toEqual({ kind: 'text', text: '', truncated: false })
    expect(await readFileWithin(root, 'src/a.ts', 6)).toEqual({ kind: 'text', text: 'one\ntw', truncated: true })
    expect(await readFileWithin(root, 'src/a.ts', 8)).toMatchObject({ truncated: false })
    await fs.writeFile(path.join(root, 'wide'), 'aя')
    expect(await readFileWithin(root, 'wide', 2)).toEqual({ kind: 'text', text: 'a', truncated: true })
  })
})
