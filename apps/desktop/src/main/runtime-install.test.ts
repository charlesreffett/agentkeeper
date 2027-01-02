import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { managedCommand } from './runtime-install'

it('builds a version-specific, checksum-verified install without interpolating arbitrary input', () => {
  const command = managedCommand('1.2.3', 'work')
  expect(command).toContain('desktop-v1.2.3')
  expect(command.indexOf('sha256sum -c')).toBeLessThan(command.indexOf('tar -xzf'))
  expect(command).toContain('connect --stdio --profile work')
  expect(() => managedCommand('1.0.0; touch bad')).toThrow()
  expect(() => managedCommand('1.0.0', '$(exit)')).toThrow()
  if (process.platform !== 'win32') expect(spawnSync('sh', ['-n'], { input: command }).status).toBe(0)
})
