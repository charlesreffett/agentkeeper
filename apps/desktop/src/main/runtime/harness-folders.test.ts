import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { describeRepairs, repairHarnessFolders } from './harness-folders'

const posix = process.platform !== 'win32'
const homes: string[] = []
afterEach(() => {
  for (const home of homes.splice(0)) {
    for (const dir of [home, path.join(home, '.claude'), path.join(home, '.claude', 'projects'), path.join(home, '.claude', 'plugins')]) fs.chmodSync(dir, 0o700)
    fs.rmSync(home, { recursive: true, force: true })
  }
})

function brokenHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-harness-home-'))
  homes.push(home)
  fs.mkdirSync(path.join(home, '.claude', 'projects', '-home-alice-src-demo'), { recursive: true })
  fs.mkdirSync(path.join(home, '.claude', 'plugins'))
  fs.mkdirSync(path.join(home, '.claude', 'backups'))
  // What a harness spawned under umask 0177 leaves behind.
  fs.chmodSync(path.join(home, '.claude', 'plugins'), 0o600)
  fs.chmodSync(path.join(home, '.claude', 'projects'), 0o600)
  return home
}

describe('harness folder repair', () => {
  it.runIf(posix)('gives the owner rwx back on 0600 harness folders and leaves good ones alone', () => {
    const home = brokenHome()
    const repairs = repairHarnessFolders({ home, env: {} })
    expect(repairs.map((r) => path.relative(home, r.path)).sort()).toEqual(['.claude/plugins', '.claude/projects'])
    expect(fs.statSync(path.join(home, '.claude', 'projects')).mode & 0o777).toBe(0o700)
    expect(fs.statSync(path.join(home, '.claude', 'plugins')).mode & 0o777).toBe(0o700)
    expect(fs.statSync(path.join(home, '.claude', 'backups')).mode & 0o777).toBe(0o777 & ~process.umask())
    // The repaired folder is walked too, so nested transcripts are reachable.
    expect(fs.existsSync(path.join(home, '.claude', 'projects', '-home-alice-src-demo'))).toBe(true)
    expect(describeRepairs(repairs)[0]).toMatch(/repaired .* mode 600 → 700/)
    expect(repairHarnessFolders({ home, env: {} })).toEqual([])
  })

  it.runIf(posix)('only reports in a dry run', () => {
    const home = brokenHome()
    const repairs = repairHarnessFolders({ home, env: {}, dryRun: true })
    expect(repairs).toHaveLength(2)
    expect(fs.statSync(path.join(home, '.claude', 'projects')).mode & 0o777).toBe(0o600)
    expect(describeRepairs(repairs).join('\n')).toMatch(/chmod u\+rwx/)
  })

  it.runIf(posix)('follows CLAUDE_CONFIG_DIR and skips folders another account owns', () => {
    const home = brokenHome()
    expect(repairHarnessFolders({ home: '/nonexistent', env: { CLAUDE_CONFIG_DIR: path.join(home, '.claude') } })).toHaveLength(2)
    const other = brokenHome()
    expect(repairHarnessFolders({ home: other, env: {}, uid: process.getuid!() + 1 })).toEqual([])
  })
})
