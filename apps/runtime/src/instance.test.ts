import { describe, expect, it } from 'vitest'
import { InvalidProfileError, normalizeProfile, resolveInstance } from './instance'

describe('runtime instance paths', () => {
  it('follows XDG on Linux, one socket per profile', () => {
    const env = { XDG_DATA_HOME: '/home/alice/.data', XDG_RUNTIME_DIR: '/run/user/1001' }
    expect(resolveInstance(undefined, { platform: 'linux', env, home: '/home/alice' })).toEqual({
      profile: 'default',
      dataDir: '/home/alice/.data/agentkeeper',
      runtimeDir: '/home/alice/.data/agentkeeper/runtime',
      socketPath: '/run/user/1001/agentkeeper/default.sock',
      logFile: '/home/alice/.data/agentkeeper/runtime/agentkeeperd.log',
    })
    const work = resolveInstance('work', { platform: 'linux', env, home: '/home/alice' })
    expect(work.dataDir).toBe('/home/alice/.data/agentkeeper/profiles/work')
    expect(work.socketPath).toBe('/run/user/1001/agentkeeper/work.sock')
  })

  it('falls back to ~/.local/share and a socket in the data folder without XDG variables', () => {
    const paths = resolveInstance('work', { platform: 'linux', env: {}, home: '/home/bob' })
    expect(paths.dataDir).toBe('/home/bob/.local/share/agentkeeper/profiles/work')
    expect(paths.socketPath).toBe('/home/bob/.local/share/agentkeeper/profiles/work/runtime/agentkeeperd.sock')
  })

  it('keeps the desktop data folder on macOS', () => {
    expect(resolveInstance(null, { platform: 'darwin', env: {}, home: '/Users/carol' }).dataDir).toBe('/Users/carol/Library/Application Support/AgentKeeper')
  })

  it('honors an explicit data folder', () => {
    const paths = resolveInstance(null, { platform: 'linux', env: { AGENTKEEPER_DATA_DIR: '/tmp/x', XDG_RUNTIME_DIR: '/run/user/1' }, home: '/h' })
    expect(paths.dataDir).toBe('/tmp/x')
    expect(paths.socketPath).toBe('/tmp/x/runtime/agentkeeperd.sock')
  })

  it('rejects profile names that could escape the data folder', () => {
    for (const bad of ['../x', 'A', 'a/b', '.hidden', 'x'.repeat(40)]) expect(() => normalizeProfile(bad)).toThrow(InvalidProfileError)
    expect(normalizeProfile('work_2')).toBe('work_2')
  })
})
