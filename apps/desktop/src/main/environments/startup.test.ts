import fs from 'node:fs'
import { afterAll, expect, it, vi } from 'vitest'

const dir = vi.hoisted(() => `${process.env.TMPDIR ?? '/tmp'}/ak-environments-startup-${process.pid}`)
vi.mock('../runtime/environment', () => ({ runtimePaths: () => ({ userData: dir, temp: dir }), runtimeInfo: () => ({ version: '1.2.3', packaged: false }) }))

import { startEnvironments, stopEnvironments } from './index'

afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }) })

it('lets the runtime start and stop when the environments folder is unusable', async () => {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(`${dir}/environments`, 'a file where the folder belongs')
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(() => startEnvironments()).not.toThrow()
  expect(log).toHaveBeenCalledWith(expect.stringContaining('[environments]'), expect.any(Error))
  await expect(stopEnvironments()).resolves.toBeUndefined()
})
