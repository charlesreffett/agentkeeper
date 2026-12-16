import { describe, expect, it } from 'vitest'
import { parseFileTarget, pathWithin } from './filePath'

describe('pathWithin', () => {
  it('makes paths relative to the root', () => {
    expect(pathWithin('/work/app', '/work/app/src/a.ts')).toBe('src/a.ts')
    expect(pathWithin('/work/app/', './src//a.ts')).toBe('src/a.ts')
    expect(pathWithin('C:\\work\\app', 'C:\\work\\app\\src\\a.ts')).toBe('src/a.ts')
  })

  it('rejects everything outside it', () => {
    for (const path of ['/work/app2/a.ts', '/etc/passwd', '../a.ts', 'src/../../a.ts', '~/a.ts', '/work/app', '']) expect(pathWithin('/work/app', path), path).toBeNull()
  })
})

describe('parseFileTarget', () => {
  it('reads paths with and without a line', () => {
    expect(parseFileTarget('src/a.ts')).toEqual({ path: 'src/a.ts' })
    expect(parseFileTarget('src/a.ts:12')).toEqual({ path: 'src/a.ts', line: 12 })
    expect(parseFileTarget('src/a.ts:12:5')).toEqual({ path: 'src/a.ts', line: 12 })
    expect(parseFileTarget('src/a.ts:12-20')).toEqual({ path: 'src/a.ts', line: 12 })
    expect(parseFileTarget('src/a.ts#L12-L20')).toEqual({ path: 'src/a.ts', line: 12 })
    expect(parseFileTarget('a.ts:3')).toEqual({ path: 'a.ts', line: 3 })
    expect(parseFileTarget('app/[id]/(group)/page.tsx')).toEqual({ path: 'app/[id]/(group)/page.tsx' })
    expect(parseFileTarget('.github/workflows/ci.yml')).toEqual({ path: '.github/workflows/ci.yml' })
    expect(parseFileTarget('C:\\work\\a.ts:3')).toEqual({ path: 'C:\\work\\a.ts', line: 3 })
  })

  it('leaves other code alone', () => {
    for (const text of ['event.key', 'README.md', 'cat src/a.ts', 'https://example.com/a.html', '//cdn/a.js', 'src/**/*.ts', 'and/or', '1/2.5', 'localhost:3000', 'feat/rail', '#L3', '']) expect(parseFileTarget(text), text).toBeNull()
  })

  it('accepts a bare name where a file is meant', () => {
    expect(parseFileTarget('README.md', true)).toEqual({ path: 'README.md' })
    for (const href of ['localhost:3000', 'mailto:a@b.com', 'https://example.com/a.html', '#top']) expect(parseFileTarget(href, true), href).toBeNull()
  })
})
