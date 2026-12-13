import { describe, expect, it } from 'vitest'
import { pseudoMessage, splitBranches } from './pseudo'

describe('pseudoMessage', () => {
  it('accents letters, pads, and brackets each plural branch', () => {
    expect(pseudoMessage('Save')).toBe('⟦Šåṽé··⟧')
    expect(pseudoMessage('one file | {count} files')).toMatch(/^⟦öñé ƒîļé.*⟧ \| ⟦\{count\} ƒîļéš.*⟧$/)
  })

  it('keeps placeholders, literals, and linked messages intact', () => {
    const out = pseudoMessage("Open {host} {'|'} @:common.action.save")
    expect(out).toContain('{host}')
    expect(out).toContain("{'|'}")
    expect(out).toContain('@:common.action.save')
  })
})

describe('splitBranches', () => {
  it('ignores pipes inside braces', () => {
    expect(splitBranches("a {'|'} b | c")).toEqual(["a {'|'} b ", ' c'])
  })
})
