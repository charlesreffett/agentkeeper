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

  it('uses day-month order and a 24-hour clock for Britain', () => {
    const date = new Date(Date.UTC(2026, 0, 5, 18, 30))
    expect(createFormatters('en-GB').date(date, { dateStyle: 'medium', timeZone: 'UTC' })).toBe('5 Jan 2026')
    expect(createFormatters('en-GB').time(date, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })).toBe('18:30')
  })

  it('formats lists and compact counts', () => {
    expect(createFormatters('en-US').list(['Claude', 'Codex', 'OpenCode'])).toBe('Claude, Codex, and OpenCode')
    expect(createFormatters('en-US').compact(1234)).toBe('1.2K')
  })

  it('keeps "ago" in compact relative times for every language', () => {
    const now = Date.UTC(2026, 0, 1)
    expect(createFormatters('en-US').relative(now - 5 * 60_000, now, 'narrow')).toBe('5m ago')
    expect(createFormatters('ru-RU').relative(now - 5 * 60_000, now, 'narrow')).toBe('5 мин. назад')
    expect(createFormatters('fr-FR').relative(now - 5 * 60_000, now, 'narrow')).toMatch(/^il y a 5\smin$/)
  })

  it('formats durations', () => {
    expect(createFormatters('en-US').duration({ hours: 2, minutes: 5 })).toBe('2h 5m')
    expect(createFormatters('en-US').duration({ minutes: 45 })).toBe('45m')
  })
})
