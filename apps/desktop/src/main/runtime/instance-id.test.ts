import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { runtimeInstanceId } from './instance-id'

it('persists one ID per profile and never silently replaces a damaged ID', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-instance-'))
  try {
    const id = runtimeInstanceId(dir)
    expect(runtimeInstanceId(dir)).toBe(id)
    expect(runtimeInstanceId(path.join(dir, 'other'))).not.toBe(id)
    fs.writeFileSync(path.join(dir, 'instance-id'), 'invalid')
    expect(() => runtimeInstanceId(dir)).toThrow('Invalid runtime instance-id')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
