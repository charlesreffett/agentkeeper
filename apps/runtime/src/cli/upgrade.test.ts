import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkArchiveEntries, compareVersions, outdatedProcess, parseEnvironment, runtimeProfile, unitFromCgroup, upgradeHold, upgradeInstall, type UpgradeSystem, type UpgradeTarget } from './upgrade'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const temp = () => { const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ak-up-'))); dirs.push(dir); return dir }

function writeInstall(dir: string, version: string, reported = version): string {
  for (const folder of ['bin', 'node/bin', 'lib/out/main']) fs.mkdirSync(path.join(dir, folder), { recursive: true })
  fs.writeFileSync(path.join(dir, 'VERSION'), `${version}\n`)
  fs.writeFileSync(path.join(dir, 'bin/agentkeeperd'), `#!/bin/sh\necho '{"version":"${reported}","protocol":2}'\n`, { mode: 0o755 })
  for (const file of ['node/bin/node', 'lib/out/main/agentkeeperd-cli.js', 'lib/out/main/agentkeeperd.js']) fs.writeFileSync(path.join(dir, file), '')
  return dir
}

function pack(version: string, change: (dir: string) => void = () => {}, reported?: string): string {
  const base = temp()
  const dir = writeInstall(path.join(base, `agentkeeperd-${version}`), version, reported)
  change(dir)
  const tarball = path.join(base, 'package.tar.gz')
  execFileSync('tar', ['-czf', tarball, '-C', base, path.basename(dir)])
  return tarball
}

const alice: UpgradeTarget = { uid: 1001, user: 'alice', profile: 'default', env: {}, pid: 10, unit: null }

/** `comesBack` decides which installed versions answer after a start. */
function fakeSystem(root: string, comesBack: (version: string) => boolean, overrides: Partial<UpgradeSystem> = {}) {
  const calls: string[] = []
  let running: string | null = '1.0.0'
  const installed = () => fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim()
  const system: UpgradeSystem = {
    targets: () => (running ? [alice] : []),
    sessions: () => ({ open: 0, busy: 0 }),
    stop: async () => { calls.push(`stop ${installed()}${upgradeHold(root) ? ' held' : ''}`); running = null },
    start: () => { calls.push(`start ${installed()}${upgradeHold(root) ? ' held' : ''}`); running = comesBack(installed()) ? installed() : null },
    runningVersion: () => running,
    backup: () => { calls.push('backup') },
    restore: () => { calls.push('restore') },
    discardBackup: () => {},
    trial: async () => { calls.push('trial') },
    ...overrides,
  }
  return { system, calls }
}

describe.skipIf(process.platform === 'win32')('upgradeInstall', () => {
  const setup = () => {
    const parent = temp()
    return { parent, root: writeInstall(path.join(parent, 'agentkeeper'), '1.0.0') }
  }
  const version = (root: string) => fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim()
  const leftovers = (parent: string) => fs.readdirSync(parent).filter((name) => name !== 'agentkeeper')

  it('proves the new version first, then stops, swaps, and starts it', async () => {
    const { parent, root } = setup()
    const { system, calls } = fakeSystem(root, () => true)
    expect(await upgradeInstall({ tarball: pack('1.1.0'), root, log: () => {}, system })).toEqual({ from: '1.0.0', to: '1.1.0' })
    expect(calls).toEqual(['trial', 'stop 1.0.0 held', 'backup', 'start 1.1.0'])
    expect(version(root)).toBe('1.1.0')
    expect(leftovers(parent)).toEqual([])
  })

  it('puts the old install and database back when the new runtime does not answer', async () => {
    const { parent, root } = setup()
    const { system, calls } = fakeSystem(root, (v) => v === '1.0.0')
    await expect(upgradeInstall({ tarball: pack('1.1.0'), root, log: () => {}, system, healthTimeoutMs: 0 })).rejects.toThrow('1.0.0 is installed and running again')
    expect(calls).toEqual(['trial', 'stop 1.0.0 held', 'backup', 'start 1.1.0', 'stop 1.1.0 held', 'restore', 'start 1.0.0'])
    expect(version(root)).toBe('1.0.0')
    expect(leftovers(parent)).toEqual([])
  })

  it('stops a runtime a client started from the old files during the swap', async () => {
    const { root } = setup()
    let looked = 0
    const bob = { ...alice, uid: 1002, user: 'bob', pid: 11 }
    const stopped: string[] = []
    const { system } = fakeSystem(root, () => true, {
      targets: () => (++looked === 1 ? [] : [bob]),
      stop: async (_root, target) => { stopped.push(target.user) },
    })
    await upgradeInstall({ tarball: pack('1.1.0'), root, log: () => {}, system })
    expect(stopped).toEqual(['bob'])
  })

  it('changes nothing for a bad archive or a build that does not start', async () => {
    const { parent, root } = setup()
    const { system, calls } = fakeSystem(root, () => true)
    const attempt = (tarball: string, extra: { sha256?: string; system?: UpgradeSystem } = {}) => upgradeInstall({ tarball, root, log: () => {}, system, ...extra })
    const garbage = path.join(temp(), 'x.tar.gz')
    fs.writeFileSync(garbage, 'not a tarball')
    await expect(attempt(garbage)).rejects.toThrow('damaged')
    await expect(attempt(pack('1.1.0'), { sha256: 'ab'.repeat(32) })).rejects.toThrow('SHA-256')
    await expect(attempt(pack('1.1.0', (dir) => fs.rmSync(path.join(dir, 'node/bin/node'))))).rejects.toThrow('incomplete')
    await expect(attempt(pack('1.1.0', () => {}, '1.0.5'))).rejects.toThrow('reports 1.0.5')
    const corrupt = pack('1.1.0')
    fs.writeFileSync(`${corrupt}.sha256`, `${'0'.repeat(64)}  package.tar.gz\n`)
    await expect(attempt(corrupt)).rejects.toThrow('SHA-256')
    await expect(attempt(pack('1.1.0'), { system: { ...system, trial: async () => { throw new Error('does not start') } } })).rejects.toThrow('does not start')
    expect(calls).toEqual([])
    expect(version(root)).toBe('1.0.0')
    expect(leftovers(parent)).toEqual([])
  })

  it('warns about open sessions and asks before stopping them', async () => {
    const { root } = setup()
    const lines: string[] = []
    const { system, calls } = fakeSystem(root, () => true, { sessions: () => ({ open: 2, busy: 1 }) })
    const base = { tarball: pack('1.1.0'), root, log: (line: string) => lines.push(line), system }
    await expect(upgradeInstall(base)).rejects.toThrow('--yes')
    await expect(upgradeInstall({ ...base, confirm: async () => false })).rejects.toThrow('nothing was changed')
    expect(calls.filter((call) => call.startsWith('stop'))).toEqual([])
    expect(lines.join('\n')).toContain('alice has 2 open session(s), 1 of them working')
    await upgradeInstall({ ...base, yes: true })
    expect(version(root)).toBe('1.1.0')
  })

  it('refuses an older version unless told otherwise', async () => {
    const { root } = setup()
    const { system } = fakeSystem(root, () => true)
    await expect(upgradeInstall({ tarball: pack('0.9.0'), root, log: () => {}, system })).rejects.toThrow('older than the installed')
    await upgradeInstall({ tarball: pack('0.9.0'), root, log: () => {}, system, yes: true })
    expect(version(root)).toBe('0.9.0')
  })

  it('reports a running process that no longer matches its install', () => {
    const { root } = setup()
    const later = Date.now() + 60_000
    expect(outdatedProcess({ version: '1.0.0', startedAt: later, install: root }, null)).toBeNull()
    expect(outdatedProcess({ version: '0.9.0', startedAt: later }, root)).toContain('0.9.0')
    expect(outdatedProcess({ version: '1.0.0', startedAt: 1, install: root }, null)).toContain('replaced after it started')
    expect(outdatedProcess({ version: '1.0.0', startedAt: later, install: `${root}-gone` }, null)).toContain('gone')
    expect(outdatedProcess({ version: '1.0.0', startedAt: 1 }, null)).toBeNull()
  })

  it('ignores a hold whose upgrade died', () => {
    const { root } = setup()
    fs.writeFileSync(`${root}.upgrading`, String(process.pid))
    expect(upgradeHold(root)).toContain('being upgraded')
    fs.writeFileSync(`${root}.upgrading`, '2147483646')
    expect(upgradeHold(root)).toBeNull()
  })
})

describe('upgrade helpers', () => {
  it('accepts one agentkeeperd folder and no path that leaves it', () => {
    checkArchiveEntries(['agentkeeperd-1.0.0/', 'agentkeeperd-1.0.0/VERSION'])
    expect(() => checkArchiveEntries(['agentkeeperd-1.0.0/../../etc/passwd'])).toThrow('unsafe')
    expect(() => checkArchiveEntries(['/etc/passwd'])).toThrow('unsafe')
    expect(() => checkArchiveEntries(['agentkeeperd-1/a', 'other/b'])).toThrow('not an agentkeeperd')
    expect(() => checkArchiveEntries([])).toThrow('not an agentkeeperd')
  })

  it('orders versions', () => {
    expect(compareVersions('0.10.0', '0.9.1')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBeLessThan(0)
  })

  it('finds the runtimes of one install and their units', () => {
    const argv = ['/opt/agentkeeper/node/bin/node', '/opt/agentkeeper/lib/out/main/agentkeeperd-cli.js', 'run']
    expect(runtimeProfile(argv, '/opt/agentkeeper')).toBe('default')
    expect(runtimeProfile([...argv, '--profile', 'work', ''], '/opt/agentkeeper')).toBe('work')
    expect(runtimeProfile([...argv.slice(0, 2), 'connect', '--stdio'], '/opt/agentkeeper')).toBeNull()
    expect(runtimeProfile(argv, '/home/carol/runtime')).toBeNull()
    expect(unitFromCgroup('0::/user.slice/user-1001.slice/user@1001.service/app.slice/agentkeeperd.service\n')).toEqual({ manager: 'user', names: ['agentkeeperd.socket', 'agentkeeperd.service'] })
    expect(unitFromCgroup('0::/system.slice/system-agentkeeperd.slice/agentkeeperd@bob.service\n')).toEqual({ manager: 'system', names: ['agentkeeperd@bob.service'] })
    expect(unitFromCgroup('0::/user.slice/user-1001.slice/session-3.scope\n')).toBeNull()
  })

  it('drops the variables that belong to one start', () => {
    expect(parseEnvironment('PATH=/bin\0LISTEN_FDS=1\0AGENTKEEPERD_BIN=/x\0A=b=c\0')).toEqual({ PATH: '/bin', A: 'b=c' })
  })
})
