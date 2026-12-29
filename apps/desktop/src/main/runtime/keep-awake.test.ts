import { spawn } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeepAwake, keepAwakeCommand } from './keep-awake'

vi.mock('../harness/bin', () => ({ findExecutable: () => null }))
const spawned = vi.hoisted(() => [] as import('node:child_process').ChildProcess[])
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>()
  return { ...actual, spawn: vi.fn((...args: Parameters<typeof actual.spawn>) => {
    const child = actual.spawn(...args)
    spawned.push(child)
    return child
  }) }
})

const sleeper = { file: process.execPath, args: ['-e', 'process.stdin.resume().on("end", () => process.exit())'], endsWithStdin: true }
const broken = { file: process.execPath, args: ['-e', 'process.exit(3)'] }
const running = (child: import('node:child_process').ChildProcess) => child.exitCode === null && child.signalCode === null
const ended = (child: import('node:child_process').ChildProcess) => (running(child) ? new Promise((resolve) => child.once('exit', resolve)) : undefined)

let working: boolean
let changes: number
let subject: KeepAwake
const create = (command: () => ReturnType<typeof keepAwakeCommand> = () => sleeper, isWorking = () => working) =>
  (subject = new KeepAwake({ working: isWorking, onChanged: () => { changes++ }, command }))

beforeEach(() => {
  vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  working = false
  changes = 0
  spawned.length = 0
  vi.mocked(spawn).mockClear()
})
afterEach(() => {
  subject?.set(false)
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('KeepAwake', () => {
  it('holds one helper across back-to-back work and lets go shortly after the last', async () => {
    create().set(true)
    vi.advanceTimersByTime(10_000)
    expect(spawned).toHaveLength(0)
    working = true
    vi.advanceTimersByTime(60_000)
    working = false
    vi.advanceTimersByTime(15_000)
    working = true
    vi.advanceTimersByTime(2_000)
    working = false
    vi.advanceTimersByTime(18_000)
    expect(spawned).toHaveLength(1)
    expect(running(spawned[0]!)).toBe(true)
    vi.advanceTimersByTime(4_000)
    await ended(spawned[0]!)
    expect(subject.state).toBe('on')
    expect(changes).toBe(0)
  })

  it('starts at once for work already under way, and stops at once when turned off', async () => {
    working = true
    expect(create().set(true)).toBe('on')
    expect(spawned).toHaveLength(1)
    expect(subject.set(true)).toBe('on')
    expect(subject.set(false)).toBe('off')
    await ended(spawned[0]!)
    vi.advanceTimersByTime(120_000)
    expect(spawned).toHaveLength(1)
  })

  it('reports a helper that fails, logs it once, and tries again only after a while', async () => {
    let command: typeof sleeper | typeof broken = broken
    working = true
    create(() => command).set(true)
    await ended(spawned[0]!)
    await vi.waitFor(() => expect(subject.state).toBe('unavailable'))
    expect(changes).toBe(1)
    vi.advanceTimersByTime(56_000)
    expect(spawned).toHaveLength(1)
    vi.advanceTimersByTime(6_000)
    expect(spawned).toHaveLength(2)
    await ended(spawned[1]!)
    await new Promise((resolve) => setImmediate(resolve))
    command = sleeper
    vi.advanceTimersByTime(62_000)
    expect(subject.state).toBe('unavailable')
    vi.advanceTimersByTime(6_000)
    expect(subject.state).toBe('on')
    expect(changes).toBe(2)
    expect(console.warn).toHaveBeenCalledTimes(1)
  })

  it('knows a missing helper before any work starts', () => {
    expect(create(() => null).set(true)).toBe('unavailable')
    working = true
    vi.advanceTimersByTime(120_000)
    expect(spawned).toHaveLength(0)
    expect(console.warn).toHaveBeenCalledTimes(1)
  })

  it('survives a program that cannot be started', async () => {
    working = true
    create(() => ({ file: '/nonexistent/helper', args: [] })).set(true)
    await vi.waitFor(() => expect(subject.state).toBe('unavailable'))
  })

  it('does not fail when the state of the work cannot be read', () => {
    create(undefined, () => { throw new Error('database is locked') }).set(true)
    vi.advanceTimersByTime(10_000)
    expect(spawned).toHaveLength(0)
    expect(console.warn).toHaveBeenCalledTimes(1)
  })
})

describe('keepAwakeCommand', () => {
  it('watches the runtime and leaves the display alone', () => {
    expect(keepAwakeCommand(42, 'darwin')).toEqual({ file: '/usr/bin/caffeinate', args: ['-i', '-w', '42'] })
    expect(keepAwakeCommand(42, 'linux', () => '/usr/bin/systemd-inhibit')).toMatchObject({ args: expect.arrayContaining(['--what=idle']), endsWithStdin: true })
    expect(keepAwakeCommand(42, 'win32')!.args.at(-1)).toContain('Wait-Process -Id 42')
  })

  it('has none where the system offers none', () => {
    expect(keepAwakeCommand(42, 'linux', () => null)).toBeNull()
    expect(keepAwakeCommand(42, 'freebsd')).toBeNull()
  })
})
