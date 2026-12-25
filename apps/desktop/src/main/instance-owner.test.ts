import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { describeInstanceOwner, instanceOwnerPid } from './instance-owner'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const temp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-owner-')); dirs.push(dir); return dir }

it.skipIf(process.platform === 'win32')('names the app that holds the data folder', () => {
  const dir = temp()
  fs.symlinkSync('my-mac.local-4242', path.join(dir, 'SingletonLock'))
  expect(instanceOwnerPid(dir)).toBe(4242)
  expect(describeInstanceOwner(dir)).toContain('(pid 4242)')
  expect(describeInstanceOwner(dir)).toContain(dir)
})

it('falls back to the runtime lock, then to no pid', () => {
  const dir = temp()
  expect(describeInstanceOwner(dir)).toContain('Another AgentKeeper already uses')
  fs.mkdirSync(path.join(dir, 'runtime'))
  fs.writeFileSync(path.join(dir, 'runtime', 'agentkeeperd.lock'), JSON.stringify({ pid: process.pid, socketPath: '/x', version: 't', startedAt: 1 }))
  expect(describeInstanceOwner(dir)).toContain(`runtime is pid ${process.pid}`)
})
