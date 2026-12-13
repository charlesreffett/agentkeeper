const CATEGORY_ORDER: Intl.LDMLPluralRule[] = ['zero', 'one', 'two', 'few', 'many', 'other']

/**
 * The plural branches a message needs in `locale`, in the order translators
 * write them between `|`. English needs `one | other`; Russian and Ukrainian
 * need `one | few | many | other`.
 */
export function pluralCategories(locale: string): Intl.LDMLPluralRule[] {
  const present = new Set(new Intl.PluralRules(locale).resolvedOptions().pluralCategories)
  return CATEGORY_ORDER.filter((category) => present.has(category))
}

/**
 * vue-i18n plural selector backed by CLDR rules. A message may omit branches
 * the locale only uses for rare numbers (French and Spanish `many` covers
 * millions); missing categories then fall through to `other`, the last branch.
 */
export function createPluralRule(locale: string): (choice: number, choicesLength: number) => number {
  const rules = new Intl.PluralRules(locale)
  const categories = pluralCategories(locale)
  return (choice, choicesLength) => {
    if (choicesLength <= 1) return 0
    const category = rules.select(Math.abs(choice))
    if (choicesLength === categories.length) return Math.max(0, categories.indexOf(category))
    const withoutRare: Intl.LDMLPluralRule[] = categories.filter((c) => c === 'one' || c === 'other' || c === 'few')
    if (choicesLength === withoutRare.length) {
      const index = withoutRare.indexOf(category)
      return index >= 0 ? index : choicesLength - 1
    }
    return Math.min(choicesLength - 1, Math.max(0, categories.indexOf(category)))
  }
}
