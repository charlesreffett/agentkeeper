import { describe, expect, it } from 'vitest'
import { createPluralRule, pluralCategories } from './plural'

describe('pluralCategories', () => {
  it('lists the branches each language needs', () => {
    expect(pluralCategories('en')).toEqual(['one', 'other'])
    expect(pluralCategories('ru')).toEqual(['one', 'few', 'many', 'other'])
    expect(pluralCategories('uk')).toEqual(['one', 'few', 'many', 'other'])
  })
})

describe('createPluralRule', () => {
  it('selects Russian and Ukrainian branches by CLDR category', () => {
    for (const locale of ['ru', 'uk']) {
      const rule = createPluralRule(locale)
      expect([1, 21, 2, 22, 5, 11, 0].map((n) => rule(n, 4))).toEqual([0, 0, 1, 1, 2, 2, 2])
    }
  })

  it('selects English one | other', () => {
    const rule = createPluralRule('en')
    expect([0, 1, 2].map((n) => rule(n, 2))).toEqual([1, 0, 1])
  })

  it('lets French and Spanish omit the rare many branch', () => {
    for (const locale of ['fr', 'es']) {
      const rule = createPluralRule(locale)
      expect(rule(1, 2)).toBe(0)
      expect(rule(5, 2)).toBe(1)
      expect(rule(1_000_000, 2)).toBe(1)
    }
  })
})
