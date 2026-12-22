import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { detectCheckoutKind, developmentDataPath } from './development-data-path'

describe('developmentDataPath', () => {
  const options = { packaged: false, appPath: '/work/feature/apps/desktop', userDataPath: '/profiles/AgentKeeper' }
  const worktree = { ...options, checkoutKind: 'linked-worktree' as const }

  it('keeps the real profile for the primary checkout', () => {
    expect(developmentDataPath({ ...options, checkoutKind: 'primary' })).toBeNull()
    expect(developmentDataPath({ ...options, checkoutKind: 'unknown' })).toBeNull()
  })

  it('isolates linked worktrees from the running app and from each other', () => {
    const first = developmentDataPath(worktree)
    expect(first).not.toBeNull()
    expect(first).not.toBe(options.userDataPath)
    expect(first).toBe(developmentDataPath(worktree))
    expect(first).not.toBe(developmentDataPath({ ...worktree, appPath: '/work/other/apps/desktop' }))
  })

  it('preserves explicit development profiles', () => {
    expect(developmentDataPath({ ...options, checkoutKind: 'primary', override: './smoke-profile' }))
      .toBe(path.resolve('./smoke-profile'))
  })

  it('leaves packaged profiles unchanged even with a development override', () => {
    expect(developmentDataPath({ ...worktree, packaged: true, override: '/tmp/smoke' })).toBeNull()
  })
})

describe('detectCheckoutKind', () => {
  it('tells a primary checkout from a linked worktree', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'ak-checkout-'))
    const primary = path.join(root, 'main')
    const linked = path.join(root, 'feature')
    mkdirSync(path.join(primary, '.git'), { recursive: true })
    mkdirSync(path.join(primary, 'apps/desktop'), { recursive: true })
    mkdirSync(path.join(linked, 'apps/desktop'), { recursive: true })
    writeFileSync(path.join(linked, '.git'), 'gitdir: ../main/.git/worktrees/feature\n')

    expect(detectCheckoutKind(path.join(primary, 'apps/desktop'))).toBe('primary')
    expect(detectCheckoutKind(path.join(linked, 'apps/desktop'))).toBe('linked-worktree')
  })
})
