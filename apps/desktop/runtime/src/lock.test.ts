import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { acquireRuntimeLock, readRuntimeLock, RuntimeLockedError, type RuntimeLockInfo } from './lock'

const dirs: string[] = []
const children: ChildProcess[] = []
afterEach(() => {
  for (const child of children.splice(0)) child.kill()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function lockFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-lock-'))
  dirs.push(dir)
  return path.join(dir, 'agentkeeperd.lock')
}

const info = (pid: number, extra: Partial<RuntimeLockInfo> = {}): RuntimeLockInfo => ({ pid, socketPath: '/tmp/x.sock', version: '1', startedAt: 1, ...extra })

describe('runtime lock', () => {
  it('is exclusive while its owner is alive, and names the owner', () => {
    const file = lockFile()
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'])
    children.push(child)
    fs.writeFileSync(file, JSON.stringify(info(child.pid!, { socketPath: '/tmp/other.sock' })))
    let thrown: unknown
    try { acquireRuntimeLock(file, info(process.pid)) } catch (error) { thrown = error }
    expect(thrown).toBeInstanceOf(RuntimeLockedError)
    expect((thrown as RuntimeLockedError).holder).toMatchObject({ pid: child.pid, socketPath: '/tmp/other.sock' })
    expect(readRuntimeLock(file)?.pid).toBe(child.pid)
  })

  it('takes over a lock whose owner died', async () => {
    const file = lockFile()
    const child = spawn(process.execPath, ['-e', ''])
    await new Promise((resolve) => child.once('exit', resolve))
    fs.writeFileSync(file, JSON.stringify(info(child.pid!)))
    expect(readRuntimeLock(file)).toBeNull()
    const lock = acquireRuntimeLock(file, info(process.pid, { startedAt: 2 }))
    expect(readRuntimeLock(file)).toMatchObject({ pid: process.pid, startedAt: 2 })
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    lock.release()
    expect(fs.existsSync(file)).toBe(false)
  })

  it('takes over a corrupt lock file', () => {
    const file = lockFile()
    fs.writeFileSync(file, 'not json')
    acquireRuntimeLock(file, info(process.pid)).release()
  })

  it('does not delete a lock someone else took after it', () => {
    const file = lockFile()
    const lock = acquireRuntimeLock(file, info(process.pid, { startedAt: 1 }))
    fs.writeFileSync(file, JSON.stringify(info(process.pid, { startedAt: 99 })))
    lock.release()
    expect(fs.existsSync(file)).toBe(true)
  })
})
