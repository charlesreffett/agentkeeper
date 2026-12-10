import { describe, expect, it } from 'vitest'
import { appendQuotedFileReferenceContext, formatFileMention, parseQuotedFileMentions } from './file-mentions'

describe('file mention formatting', () => {
  it('keeps simple paths in native @path form', () => {
    expect(formatFileMention('src/main.ts')).toBe('@src/main.ts')
  })

  it('quotes and escapes paths that cannot be represented as one bare token', () => {
    expect(formatFileMention('docs/My File.md')).toBe('@"docs/My File.md"')
    expect(formatFileMention('docs/a"b.md')).toBe('@"docs/a\\"b.md"')
    expect(formatFileMention('docs/a\\b.md')).toBe('@"docs/a\\\\b.md"')
  })
})

describe('parseQuotedFileMentions', () => {
  it('extracts quoted paths at token boundaries', () => {
    expect(parseQuotedFileMentions('compare @"docs/My File.md" and @src/plain.ts')).toEqual([
      { path: 'docs/My File.md', start: 8, end: 26 },
    ])
  })

  it('decodes escaped characters and ignores emails or incomplete tokens', () => {
    expect(parseQuotedFileMentions('x@"no.md" @"a\\"b.md" @"unfinished')).toEqual([
      { path: 'a"b.md', start: 10, end: 20 },
    ])
  })

  it('adds deduplicated path context only for quoted mentions', () => {
    expect(appendQuotedFileReferenceContext('read @src/plain.ts')).toBe('read @src/plain.ts')
    expect(appendQuotedFileReferenceContext('read @"My File.md" and @"My File.md"')).toBe(
      'read @"My File.md" and @"My File.md"\n\n' +
      'Referenced file paths relative to the session cwd (contents are not included): ["My File.md"]',
    )
  })
})
