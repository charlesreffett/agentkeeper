import { describe, expect, it } from 'vitest'
import path from 'node:path'
import { developmentDataPath } from './development-data-path'

describe('developmentDataPath', () => {
  const options = { packaged: false, appPath: '/work/main/apps/desktop', userDataPath: '/profiles/AgentKeeper' }

  it('isolates development from the running app and other worktrees', () => {
    const first = developmentDataPath(options)
    expect(first).not.toBe(options.userDataPath)
    expect(first).toBe(developmentDataPath(options))
    expect(first).not.toBe(developmentDataPath({ ...options, appPath: '/work/feature/apps/desktop' }))
  })

  it('preserves explicit development profiles', () => {
    expect(developmentDataPath({ ...options, override: './smoke-profile' })).toBe(path.resolve('./smoke-profile'))
  })

  it('leaves packaged profiles unchanged even with a development override', () => {
    expect(developmentDataPath({ ...options, packaged: true, override: '/tmp/smoke' })).toBeNull()
  })
})
