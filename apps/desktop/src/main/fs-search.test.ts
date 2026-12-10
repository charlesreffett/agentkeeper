import { describe, expect, it } from 'vitest'
import { matchTier, rankFiles } from './fs-search'

const files = [
  'apps/desktop/src/renderer/src/components/MessageInput.vue',
  'apps/desktop/src/renderer/src/components/CommandAutocomplete.vue',
  'apps/desktop/src/main/ipc.ts',
  'apps/desktop/src/shared/ipc-contract.ts',
  'docs/message-input-notes.md',
  'README.md',
  'packages/core/src/index.ts',
  'apps/desktop/src/main/index.ts',
]

describe('matchTier', () => {
  it('orders exact, prefix, substring and subsequence basename matches before path matches', () => {
    expect(matchTier('a/ipc.ts', 'ipc.ts')).toBe(0)
    expect(matchTier('a/ipc.ts', 'ipc')).toBe(1)
    expect(matchTier('a/my-ipc.ts', 'ipc')).toBe(2)
    expect(matchTier('a/MessageInput.vue', 'msginp')).toBe(3)
    expect(matchTier('renderer/x.ts', 'render')).toBe(4)
    expect(matchTier('renderer/x.ts', 'rndr/x')).toBe(5)
    expect(matchTier('a/b.ts', 'zzz')).toBeNull()
  })

  it('is case-insensitive against an already-lowercased query', () => {
    expect(matchTier('README.md', 'readme')).toBe(1)
  })
})

describe('rankFiles', () => {
  it('returns nothing for an empty query', () => {
    expect(rankFiles(files, '   ')).toEqual([])
  })

  it('ranks basename matches above path-only matches', () => {
    const paths = rankFiles(files, 'ipc').map((r) => r.path)
    expect(paths).toEqual(['apps/desktop/src/main/ipc.ts', 'apps/desktop/src/shared/ipc-contract.ts'])
  })

  it('breaks ties within a tier by shorter path', () => {
    const paths = rankFiles(files, 'index').map((r) => r.path)
    expect(paths).toEqual(['packages/core/src/index.ts', 'apps/desktop/src/main/index.ts'])
  })

  it('puts fuzzy basename hits ahead of directory hits', () => {
    const paths = rankFiles(files, 'components').map((r) => r.path)
    expect(paths).toHaveLength(2)
    const fuzzy = rankFiles(files, 'msginput').map((r) => r.path)
    expect(fuzzy[0]).toBe('apps/desktop/src/renderer/src/components/MessageInput.vue')
  })

  it('matches path-qualified queries and strips a leading ./', () => {
    expect(rankFiles(files, './main/ipc').map((r) => r.path)).toEqual(['apps/desktop/src/main/ipc.ts'])
  })

  it('caps results and exposes the basename', () => {
    const many = Array.from({ length: 120 }, (_, i) => `src/file${i}.ts`)
    const results = rankFiles(many, 'file', 50)
    expect(results).toHaveLength(50)
    expect(results[0]).toEqual({ path: 'src/file0.ts', name: 'file0.ts' })
  })
})
