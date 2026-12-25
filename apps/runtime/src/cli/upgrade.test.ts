import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkArchiveEntries, compareVersions, outdatedProcess, parseEnvironment, realSystem, runtimeProfile, unitFromCgroup, upgradeHold, upgradeInstall, type UpgradeSystem, type UpgradeTarget } from './upgrade'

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
    backup: () => { calls.push('backup'); return '/backup' },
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

describe.skipIf(process.platform === 'win32')('rolling back databases', () => {
  const bob: UpgradeTarget = { ...alice, uid: 1002, user: 'bob', pid: 11 }
  const setup = () => writeInstall(path.join(temp(), 'agentkeeper'), '1.0.0')
  const installed = (root: string) => fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim()

  /**
   * One database per account, holding a line for every version that opened it.
   * `seen` lists what each look at the running processes finds; the last entry
   * repeats. Only 1.0.0 answers.
   */
  function world(root: string, seen: UpgradeTarget[][], overrides: Partial<UpgradeSystem> = {}) {
    const live: Record<string, string> = { alice: 'data', bob: 'data' }
    const copies: Record<string, string> = {}
    const running = new Map<string, string>()
    const calls: string[] = []
    const system: UpgradeSystem = {
      targets: () => {
        const found = seen.length > 1 ? seen.shift()! : seen[0]!
        for (const target of found) if (!running.has(target.user)) { running.set(target.user, '1.0.0'); live[target.user] += '+1.0.0' }
        return found
      },
      sessions: () => ({ open: 0, busy: 0 }),
      stop: async (_root, { user }) => { running.delete(user) },
      start: (_root, { user, pid }) => {
        calls.push(`start ${user} ${installed(root)}`)
        if (pid === null) return
        running.set(user, installed(root))
        live[user] += `+${installed(root)}`
      },
      runningVersion: (_root, { user }) => (installed(root) === '1.0.0' ? running.get(user) ?? null : null),
      backup: ({ user }) => { calls.push(`backup ${user}`); copies[user] = live[user]!; return `/home/${user}/copy` },
      restore: ({ user }) => { calls.push(`restore ${user}`); live[user] = copies[user]! },
      discardBackup: ({ user }) => { delete copies[user] },
      trial: async () => {},
      ...overrides,
    }
    const upgrade = () => upgradeInstall({ tarball: pack('1.1.0'), root, log: () => {}, system, healthTimeoutMs: 0 }).then(() => 'upgraded', (error: Error) => error.message)
    return { live, copies, calls, system, upgrade }
  }

  it('backs up a late runtime after stopping it', async () => {
    const w = world(setup(), [[alice], [bob], []])
    expect(await w.upgrade()).toContain('1.0.0 is installed and running again')
    expect(w.live).toEqual({ alice: 'data+1.0.0+1.0.0', bob: 'data+1.0.0+1.0.0' })
    expect(w.copies).toEqual({})
  })

  it('keeps what a known account wrote after its first backup', async () => {
    const w = world(setup(), [[alice], [alice], []], {})
    const { stop } = w.system
    let stops = 0
    w.system.stop = async (root, target) => { if (++stops === 2) w.live['alice'] += '+late write'; await stop(root, target) }
    expect(await w.upgrade()).toContain('running again')
    expect(w.live['alice']).toBe('data+1.0.0+1.0.0+late write+1.0.0')
    expect(w.calls.filter((call) => /backup|restore/.test(call))).toEqual(['backup alice', 'backup alice', 'restore alice'])
  })

  it('backs up an account that only has its socket up', async () => {
    const w = world(setup(), [[alice, { ...bob, pid: null }], []])
    const { start } = w.system
    w.system.start = (root, target) => { start(root, target); if (target.user === 'bob') w.live['bob'] += `+client on ${installed(root)}` }
    await w.upgrade()
    expect(w.live['bob']).toBe('data+1.0.0+client on 1.0.0')
  })

  it('leaves databases alone when the new version never started', async () => {
    let looked = 0
    const w = world(setup(), [[alice]])
    const { targets } = w.system
    w.system.targets = (root) => { if (++looked === 2) throw new Error('cannot look'); return targets(root) }
    expect(await w.upgrade()).toContain('cannot look. 1.0.0 is installed and running again')
    expect(w.calls).toEqual(['backup alice', 'start alice 1.0.0'])
  })

  it('restores and starts the other accounts when one restore fails', async () => {
    const root = setup()
    const w = world(root, [[alice, bob], []])
    const { restore } = w.system
    w.system.restore = (target) => { if (target.user === 'alice') throw new Error('No space left on device'); restore(target) }
    const message = await w.upgrade()
    expect(message).toContain('the runtime of alice did not come back')
    expect(message).toContain('the database of alice was not put back (No space left on device)')
    expect(message).toContain('its backup is in /home/alice/copy')
    expect(message).not.toContain('bob')
    expect(w.calls.filter((call) => call.endsWith('1.0.0'))).toEqual(['start bob 1.0.0'])
    expect(w.live['bob']).toBe('data+1.0.0+1.0.0')
    expect(Object.keys(w.copies)).toEqual(['alice'])
    expect(installed(root)).toBe('1.0.0')
  })

  it('does not replace a database whose runtime will not stop, or start old code on one it has no copy of', async () => {
    const w = world(setup(), [[alice], [], [bob]])
    const { stop } = w.system
    let stops = 0
    w.system.stop = async (root, target) => { if (++stops === 2) throw new Error('alice does not stop'); await stop(root, target) }
    const message = await w.upgrade()
    expect(message).toContain('alice does not stop')
    expect(message).toMatch(/database of bob was not put back .*there is no backup of it/)
    expect(w.calls).toEqual(['backup alice', 'start alice 1.1.0'])
    expect(Object.keys(w.copies)).toEqual(['alice'])
  })

  describe('real copies', () => {
    const files = (dir: string) => Object.fromEntries(fs.readdirSync(dir).filter((name) => name.startsWith('agentkeeper.db')).sort().map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')]))
    const write = (dir: string, content: Record<string, string>) => { for (const name of Object.keys(files(dir))) fs.rmSync(path.join(dir, name)); for (const [name, text] of Object.entries(content)) fs.writeFileSync(path.join(dir, name), text) }
    const self = (dir: string): UpgradeTarget => ({ ...alice, uid: process.getuid!(), user: 'me', env: { HOME: dir, AGENTKEEPER_DATA_DIR: dir } })
    const newer = { 'agentkeeper.db': 'new', 'agentkeeper.db-shm': 'new shm', 'agentkeeper.db-wal': 'new wal' }

    /** A disk that fills up while the nth file is copied. */
    function withFullDisk(nth: number, run: () => void) {
      const bin = temp()
      fs.writeFileSync(path.join(bin, 'cp'), `#!/bin/sh\necho x >> '${bin}/calls'\n[ "$(wc -l < '${bin}/calls')" -lt ${nth} ] && exec /bin/cp "$@"\nfor last; do :; done\nprintf ne > "$last"\necho 'No space left on device' >&2\nexit 1\n`, { mode: 0o755 })
      const before = process.env['PATH']
      process.env['PATH'] = `${bin}:${before}`
      try { run() } finally { process.env['PATH'] = before }
    }

    it('never leaves another -wal or -shm beside a restored database', () => {
      const dir = temp()
      const target = self(dir)
      for (const old of <Record<string, string>[]>[{ 'agentkeeper.db': 'old' }, { 'agentkeeper.db': 'old', 'agentkeeper.db-wal': 'old wal' }, {}]) {
        write(dir, old)
        const location = realSystem.backup(target)
        expect(files(location)).toEqual(old)
        write(dir, newer)
        realSystem.restore(target)
        expect(files(dir)).toEqual(old)
      }
      realSystem.discardBackup(target)
      expect(fs.readdirSync(path.join(dir, 'runtime'))).toEqual([])
      write(dir, newer)
      expect(() => realSystem.restore(target)).toThrow('no complete copy')
      expect(files(dir)).toEqual(newer)
    })

    it.each([1, 2])('keeps the live database and the backup when copy %i of a restore fails part way', (nth) => {
      const dir = temp()
      const target = self(dir)
      const old = { 'agentkeeper.db': 'old', 'agentkeeper.db-wal': 'old wal' }
      write(dir, old)
      const location = realSystem.backup(target)
      write(dir, newer)
      withFullDisk(nth, () => expect(() => realSystem.restore(target)).toThrow('No space left on device'))
      expect(files(dir)).toEqual(newer)
      expect(files(location)).toEqual(old)
      realSystem.restore(target)
      expect(files(dir)).toEqual(old)
    })

    it('keeps the earlier backup when a fresh one fails part way', () => {
      const dir = temp()
      const target = self(dir)
      write(dir, { 'agentkeeper.db': 'old' })
      const location = realSystem.backup(target)
      write(dir, newer)
      withFullDisk(2, () => expect(() => realSystem.backup(target)).toThrow('No space left on device'))
      expect(files(location)).toEqual({ 'agentkeeper.db': 'old' })
      expect(fs.readdirSync(path.join(dir, 'runtime'))).toEqual([path.basename(location)])
    })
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
