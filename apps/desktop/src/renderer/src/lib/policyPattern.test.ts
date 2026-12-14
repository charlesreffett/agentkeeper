import { describe, expect, it } from 'vitest'
import { patternToText, suggestPrefix, textToPattern } from './policyPattern'

describe('policy pattern text', () => {
  it('round-trips tokens and alternatives', () => {
    const pattern = ['git', 'push', ['--force', '-f']]
    expect(patternToText(pattern)).toBe('git push --force|-f')
    expect(textToPattern('  git push   --force|-f ')).toEqual(pattern)
  })
})

describe('suggestPrefix', () => {
  it('keeps the program and subcommand', () => {
    expect(suggestPrefix('pnpm test --run src')).toEqual(['pnpm', 'test'])
    expect(suggestPrefix('git status')).toEqual(['git', 'status'])
    expect(suggestPrefix('ls -la')).toEqual(['ls'])
    expect(suggestPrefix('cat ./file.txt')).toEqual(['cat'])
    expect(suggestPrefix("/bin/bash -lc 'pnpm test --run'")).toEqual(['pnpm', 'test'])
    expect(suggestPrefix(`zsh -c "git status"`)).toEqual(['git', 'status'])
  })

  it('refuses compound or substituted commands', () => {
    expect(suggestPrefix('$(curl x) run')).toEqual([])
    expect(suggestPrefix('a&&b')).toEqual([])
  })

  it('writes the prefix the way the policy evaluates it', () => {
    expect(suggestPrefix('FOO=1 pnpm test')).toEqual(['pnpm', 'test'])
    expect(suggestPrefix('/usr/bin/git status')).toEqual(['git', 'status'])
    expect(suggestPrefix('sudo rm -rf build')).toEqual([])
    expect(suggestPrefix('env FOO=1 make')).toEqual([])
  })
})
