import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { executableSearchDirs, resolveBin, STUB_HARNESS_ENV } from './bin'

afterEach(() => { vi.unstubAllEnvs() })

it('starts no CLI from PATH with the stub harness, only one that was configured', () => {
  const config = { harnessId: 'none', fallbackBins: ['sh'], envVar: 'AK_TEST_BIN' }
  vi.stubEnv(STUB_HARNESS_ENV, '')
  expect(resolveBin(config)).toMatch(/\/sh$/)
  vi.stubEnv(STUB_HARNESS_ENV, '1')
  expect(resolveBin(config)).toBeNull()
  vi.stubEnv('AK_TEST_BIN', '/bin/sh')
  expect(resolveBin(config)).toBe('/bin/sh')
})

describe('harness executable search directories', () => {
  it('adds conventional macOS user CLI locations to a GUI PATH', () => {
    const dirs = executableSearchDirs('/usr/bin:/bin', '/Users/tester', 'darwin')

    expect(dirs).toEqual(expect.arrayContaining([
      '/usr/bin',
      '/bin',
      path.join('/Users/tester', '.local', 'bin'),
      path.join('/Users/tester', '.opencode', 'bin'),
      path.join('/Users/tester', '.grok', 'bin'),
      path.join('/Users/tester', 'Library', 'pnpm'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
    ]))
  })

  it('deduplicates locations already present in PATH', () => {
    const dirs = executableSearchDirs('/usr/local/bin:/usr/bin:/usr/local/bin', '/home/tester', 'linux')

    expect(dirs.filter((dir) => dir === '/usr/local/bin')).toHaveLength(1)
  })
})
