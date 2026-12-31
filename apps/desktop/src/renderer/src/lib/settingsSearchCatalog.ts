import { EN_MESSAGES, type MessageKey, type Translate } from '@shared/i18n/messages'
import { settingsSearchEntries, type SettingsSearchResult } from './settingsSearch'
import { settingsSearchConcepts } from './settingsSearchConcepts'

/** Shared by the sidebar and integration tests so tests exercise actual indexing. */
export function buildSettingsSearchCatalog(
  sections: { path: string; label: string }[],
  translate: Translate,
): SettingsSearchResult[] {
  return [
    ...sections.map(section => ({ ...section, section: section.label })),
    ...settingsSearchEntries.map(entry => {
      // i18n-ignore: translation key suffix
      const hintKey = `${entry.key}Hint`
      const hint = hintKey.split('.').reduce<unknown>((value, key) => value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined, EN_MESSAGES)
      const keywords = settingsSearchConcepts.filter(concept => concept.keys.includes(entry.key))
        .flatMap(concept => translate(concept.termsKey).split(';').map(term => term.trim()))
      return {
        ...entry, keywords, label: translate(entry.key),
        section: sections.find(section => section.path === entry.path || entry.path.startsWith(section.path + '/'))?.label ?? '',
        description: typeof hint === 'string' ? translate(hintKey as MessageKey) : undefined,
      }
    }),
  ]
}
