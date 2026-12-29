import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LOCK_FILE, processAlive, readRuntimeLock, runtimeDirectory } from '@agentkeeper/runtime'
import { build } from 'vite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { RUNTIME_METHOD_CONTRACT } from '../shared/runtime-contract'
import { RuntimeKeptError, RuntimeSupervisor, type ConflictChoice, type RuntimeConflict } from './runtime-process'

let built: string
let userData: string
let lockFile: string
const pids = new Set<number>()
const supervisors = new Set<() => Promise<void>>()

beforeAll(async () => {
  built = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-daemon-'))
  await build({
    configFile: false, logLevel: 'silent',
    build: {
      outDir: built, target: 'node22', ssr: path.join(__dirname, 'fixtures/runtime-fixture.ts'),
      rollupOptions: { output: { format: 'cjs', entryFileNames: 'agentkeeperd.cjs' } },
    },
    ssr: { noExternal: true },
  })
}, 60_000)
afterAll(() => fs.rmSync(built, { recursive: true, force: true }))

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  userData = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-sup-'))
  lockFile = path.join(runtimeDirectory(userData), LOCK_FILE)
  fixture()
})
afterEach(async () => {
  for (const stop of supervisors) await stop()
  supervisors.clear()
  for (const pid of pids) try { process.kill(pid, 'SIGKILL') } catch { /* Already gone. */ }
  pids.clear()
  vi.restoreAllMocks()
  await new Promise((resolve) => setTimeout(resolve, 50))
  fs.rmSync(userData, { recursive: true, force: true })
})

function fixture(options: { methods?: readonly string[]; sessions?: number; protocol?: number } = {}): void {
  fs.writeFileSync(path.join(userData, 'fixture.json'), JSON.stringify({ methods: RUNTIME_METHOD_CONTRACT, sessions: 0, ...options }))
}

function supervisor({ keep = true, version = '2', choice = 'use' as ConflictChoice } = {}) {
  const settings = { keep, awake: false }
  const events: string[] = []
  const conflicts: RuntimeConflict[] = []
  const statuses: string[] = []
  const subject = new RuntimeSupervisor({
    script: path.join(built, 'agentkeeperd.cjs'), electronBinary: process.execPath, userData, temp: os.tmpdir(), version, packaged: false,
    capabilities: [], topics: ['*'], keepRunning: () => settings.keep, keepAwake: () => settings.awake,
    onConflict: async (conflict) => { conflicts.push(conflict); return choice },
    onChanged: () => {}, onEvent: (event) => events.push(event.topic), onSnapshot: () => {}, onStatus: ({ state }) => statuses.push(state),
  })
  supervisors.add(() => { settings.keep = false; return subject.stop() })
  return { subject, settings, events, conflicts, statuses }
}

async function started(options: Parameters<typeof supervisor>[0] = {}) {
  const made = supervisor(options)
  await made.subject.start()
  await vi.waitFor(() => expect(made.subject.background).not.toBeNull())
  pids.add(made.subject.pid!)
  return { ...made, pid: made.subject.pid! }
}

const gone = (pid: number) => vi.waitFor(() => expect(processAlive(pid)).toBe(false), { timeout: 5_000 })

describe('quitting', () => {
  it('stops the runtime by default', async () => {
    const { subject, pid } = await started({ keep: false })
    await subject.stop()
    await gone(pid)
    expect(readRuntimeLock(lockFile)).toBeNull()
  })

  it('leaves a kept runtime running, and the next start attaches and replays what was missed', async () => {
    const first = await started()
    await first.subject.client.call('emit', ['seen'])
    await vi.waitFor(() => expect(first.events).toEqual(['seen']))
    await first.subject.stop()
    expect(processAlive(first.pid)).toBe(true)

    const between = await started()
    await between.subject.client.call('emit', ['missed'])
    await between.subject.stop()
    fs.writeFileSync(path.join(runtimeDirectory(userData), 'desktop-cursor.json'), '{"seq":1}')

    const second = await started()
    expect(second.pid).toBe(first.pid)
    expect(second.events).toEqual(['missed'])
    expect(second.conflicts).toEqual([])
    second.settings.keep = false
    await second.subject.stop()
    await gone(first.pid)
  })

  it('applies the setting to the running runtime', async () => {
    const { subject, settings, pid } = await started({ keep: false })
    settings.keep = true
    await subject.updateLifetime()
    expect(subject.background).toMatchObject({ managed: true, keepRunning: true, keepAwake: 'off' })
    settings.awake = true
    await subject.updateLifetime()
    expect(subject.background).toMatchObject({ keepRunning: true, keepAwake: 'unavailable' })
    expect(subject.pid).toBe(pid)
    await subject.stop()
    expect(processAlive(pid)).toBe(true)
  })
})

describe('a runtime from another version', () => {
  it('is replaced without a question when nothing runs in it', async () => {
    const old = await started({ version: '1' })
    await old.subject.stop()
    const next = await started()
    expect(next.pid).not.toBe(old.pid)
    expect(next.subject.client.server?.version).toBe('2')
    expect(next.conflicts).toEqual([])
    expect(next.statuses).toEqual([])
    expect(processAlive(old.pid)).toBe(false)
  })

  it('is used while it works, if it can do everything this version needs', async () => {
    fixture({ sessions: 1 })
    const old = await started({ version: '1' })
    await old.subject.stop()
    const next = await started()
    expect(next.pid).toBe(old.pid)
    expect(next.conflicts).toEqual([])
  })

  it('is not used without asking when it lacks features', async () => {
    fixture({ sessions: 1, methods: ['emit'] })
    const old = await started({ version: '1' })
    await old.subject.stop()
    const kept = await started({ choice: 'use' })
    expect(kept.pid).toBe(old.pid)
    expect(kept.conflicts).toEqual([{ kind: 'outdated', pid: old.pid, version: '1', work: { sessions: 1, tasks: 0 } }])
    await kept.subject.stop()
    const replaced = await started({ choice: 'replace' })
    expect(replaced.pid).not.toBe(old.pid)
    expect(processAlive(old.pid)).toBe(false)
  })

  it('with another protocol is stopped only when the user says so', async () => {
    fixture({ sessions: 1, protocol: 99 })
    const daemon = spawn(process.execPath, [path.join(built, 'agentkeeperd.cjs')], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', AGENTKEEPER_RUNTIME_USER_DATA: userData, AGENTKEEPER_RUNTIME_VERSION: '9', AGENTKEEPER_RUNTIME_KEEP_RUNNING: '1' },
      stdio: ['ignore', 'ignore', 'ignore'],
    })
    const exited = new Promise((resolve) => daemon.once('exit', resolve))
    pids.add(daemon.pid!)
    await vi.waitFor(() => expect(readRuntimeLock(lockFile)?.pid).toBe(daemon.pid), { timeout: 5_000 })
    const quit = supervisor({ choice: 'quit' })
    await expect(quit.subject.start()).rejects.toBeInstanceOf(RuntimeKeptError)
    await quit.subject.stop()
    expect(quit.conflicts).toMatchObject([{ kind: 'incompatible', version: '9', work: { sessions: 1 } }])
    expect(processAlive(daemon.pid!)).toBe(true)
    fixture()
    const next = await started({ choice: 'replace' })
    await exited
    expect(next.pid).not.toBe(daemon.pid)
  })
})

it('starts over when the runtime it was attaching to goes away', async () => {
  const old = await started()
  await old.subject.stop()
  process.kill(old.pid, 'SIGSTOP')
  const next = supervisor()
  const starting = next.subject.start()
  await new Promise((resolve) => setTimeout(resolve, 300))
  process.kill(old.pid, 'SIGKILL')
  await starting
  pids.add(next.subject.pid!)
  expect(next.subject.pid).not.toBe(old.pid)
})

it.skipIf(process.platform === 'win32')('does not mistake another program with the recorded pid for the runtime', async () => {
  const other = spawn('sleep', ['30'], { stdio: 'ignore' })
  pids.add(other.pid!)
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 })
  fs.writeFileSync(lockFile, JSON.stringify({ pid: other.pid, socketPath: '/nowhere', version: '1', startedAt: 1 }))
  const { pid } = await started()
  expect(pid).not.toBe(other.pid)
  expect(processAlive(other.pid!)).toBe(true)
})
