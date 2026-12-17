import { describe, expect, it } from 'vitest'
import { effortLabel } from './effortLabel'

describe('effortLabel', () => {
  it('names known levels', () => {
    expect(effortLabel('low')).toBe('Low')
    expect(effortLabel('xhigh')).toBe('Extra high')
  })

  it('falls back to the id a harness reports', () => {
    expect(effortLabel('turbo')).toBe('Turbo')
  })
})
