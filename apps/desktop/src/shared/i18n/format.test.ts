import { describe, expect, it } from 'vitest'
import { createFormatters } from './format'

describe('createFormatters', () => {
  it('formats relative times with the region', () => {
    const now = Date.UTC(2026, 0, 1)
    expect(createFormatters('en-US').relative(now - 5 * 60_000, now)).toBe('5 minutes ago')
    expect(createFormatters('ru-RU').relative(now - 5 * 60_000, now)).toBe('5 минут назад')
    expect(createFormatters('en-US').relative(now - 10_000, now)).toBe('now')
  })

  it('keeps currency in USD while following the region layout', () => {
    expect(createFormatters('en-US').currency(12.5)).toBe('$12.50')
    expect(createFormatters('fr-FR').currency(12.5)).toMatch(/^12,50\s\$US$/)
  })

  it('formats lists and compact counts', () => {
    expect(createFormatters('en-US').list(['Claude', 'Codex', 'OpenCode'])).toBe('Claude, Codex, and OpenCode')
    expect(createFormatters('en-US').compact(1234)).toBe('1.2K')
  })
})
