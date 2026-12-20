import { describe, expect, it } from 'vitest'
import { searchSettings, settingsSearchEntries } from './settingsSearch'
import { buildSettingsSearchCatalog } from './settingsSearchCatalog'
import { settingsSections } from './settingsSections'
import { settingsSearchConcepts } from './settingsSearchConcepts'
import { EN_MESSAGES, createAppI18n, bindTranslate } from '@shared/i18n/messages'

const items = [
  { path: '/settings/general', label: 'Session notifications', description: 'Play a sound when agents finish', section: 'General' },
  { path: '/settings/appearance', label: 'UI font size', section: 'Appearance' },
]
describe('Settings search', () => {
  it('matches exact titles and descriptions across sections', () => {
    expect(searchSettings('session notifications', items)).toEqual([items[0]])
    expect(searchSettings('sound', items)).toEqual([items[0]])
    expect(searchSettings('appearance font', items)).toEqual([items[1]])
  })
  it('normalizes case, accents and whitespace and requires every term', () => {
    expect(searchSettings('  UI   FÓNT ', items)).toEqual([items[1]])
    expect(searchSettings('font notifications', items)).toEqual([])
    expect(searchSettings(' ', items)).toEqual([])
  })
  it('keeps every indexed result connected to a rendered anchor', () => {
    const sources = Object.values(import.meta.glob('../views/settings/*.vue', { query: '?raw', import: 'default', eager: true }))
      .concat(Object.values(import.meta.glob('../components/settings/*.vue', { query: '?raw', import: 'default', eager: true }))).join('\n')
    for (const entry of settingsSearchEntries) expect(sources).toContain(`:data-setting-key="'${entry.key}'"`)
    expect(new Set(settingsSearchEntries.map(entry => `${entry.path}:${entry.key}`)).size).toBe(settingsSearchEntries.length)
  })
})

describe('Expanded settings search', () => {
  const font = { path: '/settings/appearance', label: 'UI font size', section: 'Appearance', keywords: ['zoom', 'scaling', 'make text bigger', 'agrandir le texte'] }
  const sound = { path: '/settings/general', label: 'Notification sound', section: 'General', keywords: ['mute', 'silence', 'stop making noise'] }
  it('finds curated synonyms and natural-language intents', () => {
    expect(searchSettings('zoom', [font, sound])).toEqual([font])
    expect(searchSettings('make text bigger', [font, sound])).toEqual([font])
    expect(searchSettings('stop making noise', [font, sound])).toEqual([sound])
    expect(searchSettings('agrandir le texte', [font, sound])).toEqual([font])
  })
  it('handles insertions, deletions, substitutions and transpositions', () => {
    for (const query of ['foont', 'apearance', 'sounx', 'soudn', 'notifcation']) {
      expect(searchSettings(query, [font, sound]).length).toBeGreaterThan(0)
    }
  })
  it('does not fuzzy-match short words, unrelated queries or huge pasted text', () => {
    expect(searchSettings('zom', [font, sound])).toEqual([])
    expect(searchSettings('quantum banana', [font, sound])).toEqual([])
    expect(searchSettings('zoom '.repeat(100), [font, sound])).toEqual([])
  })
  it('ranks direct titles above synonyms and typos with stable ties', () => {
    const exact = { path: '/settings/zoom', label: 'Zoom', section: 'General' }
    const typo = { path: '/settings/zoom', label: 'Zoon', section: 'General' }
    expect(searchSettings('zoom', [typo, font, exact])).toEqual([exact, font, typo])
    expect(searchSettings('zoom', [font, { ...font }])).toEqual([font, font])
  })
  it('uses keywords even when the visible label is translated', () => {
    expect(searchSettings('zoom', [{ ...font, label: 'Taille de police', section: 'Apparence' }])).toHaveLength(1)
  })
})

it('connects every concept to indexed settings and nonempty translated vocabulary', () => {
  const keys = new Set(settingsSearchEntries.map(entry => entry.key))
  const catalogs = Object.values(import.meta.glob('../../../shared/i18n/locales/{en,es,fr,ru,uk}/settings.json', { import: 'default', eager: true })) as { searchTerms: Record<string, string> }[]
  expect(catalogs.length).toBeGreaterThan(0)
  for (const concept of settingsSearchConcepts) {
    for (const key of concept.keys) expect(keys.has(key as typeof settingsSearchEntries[number]['key'])).toBe(true)
    const name = concept.termsKey.split('.').pop()!
    expect(EN_MESSAGES.settings.searchTerms[name as keyof typeof EN_MESSAGES.settings.searchTerms]).toBeTruthy()
    for (const catalog of catalogs) expect(catalog.searchTerms[name]?.trim()).toBeTruthy()
  }
})

// Exercise the same translation-and-splitting path as the sidebar. Pipes are
// reserved for plural messages by Vue i18n and must never delimit vocabulary.
it('preserves intent phrases through the real translator in every shipped locale', () => {
  for (const locale of ['en', 'en-GB', 'es-419', 'es-ES', 'fr', 'fr-CA', 'ru', 'uk'] as const) {
    const appI18n = createAppI18n({ locale, includePseudo: false, development: false })
    const translate = bindTranslate(() => appI18n)
    const items = buildSettingsSearchCatalog(settingsSections.map(section => ({ ...section, label: translate(section.labelKey) })), translate)
    expect(searchSettings('make text bigger', items).map(item => item.key)).toContain('settings.appearance.uiFontSize')
    expect(searchSettings('stop making noise', items).map(item => item.key)).toContain('settings.general.sound')
    appI18n.dispose()
  }
})

function withCatalog(locale: Parameters<typeof createAppI18n>[0]['locale'], check: (catalog: ReturnType<typeof buildSettingsSearchCatalog>) => void) {
  const appI18n = createAppI18n({ locale, includePseudo: false, development: false })
  const translate = bindTranslate(() => appI18n)
  try {
    check(buildSettingsSearchCatalog([
      ...settingsSections.map(section => ({ ...section, label: translate(section.labelKey) })),
      { path: '/plugin/example/settings/connection', label: 'Example tracker connection' },
    ], translate))
  } finally {
    appI18n.dispose()
  }
}

describe('Real settings catalog search criteria', () => {
  it.each([
    ['exact title', 'UI font size', 'settings.appearance.uiFontSize'],
    ['partial title', 'translucent', 'settings.appearance.translucentSidebar'],
    ['description only', 'signed-out tabs', 'settings.links.agentTools'],
    ['category plus title', 'appearance font', 'settings.appearance.uiFont'],
    ['keyword', 'zoom', 'settings.appearance.uiFontSize'],
    ['synonym', 'typeface', 'settings.appearance.uiFont'],
    ['natural-language font intent', 'make text bigger', 'settings.appearance.uiFontSize'],
    ['theme intent', 'night mode', 'settings.appearance.colorScheme'],
    ['notification intent', 'notify me when done', 'settings.general.sessionNotifications'],
    ['sound intent', 'stop making noise', 'settings.general.sound'],
    ['language intent', 'reply in another language', 'settings.language.sessionLanguage'],
    ['region vocabulary', 'currency', 'settings.language.regionalFormat'],
    ['cleanup intent', 'delete old chats', 'settings.general.autoDelete'],
    ['model intent', 'switch ai', 'settings.models.harnessAndModel'],
    ['reasoning intent', 'think harder', 'settings.models.defaultEffort'],
    ['worktree vocabulary', 'isolated branch', 'settings.general.useWorktree'],
    ['permissions intent', 'restrict tools', 'settings.policy.globalTitle'],
    ['voice intent', 'speak instead of typing', 'settings.voice.conversation'],
    ['remote intent', 'connect another device', 'settings.remote.mobileTitle'],
    ['updates vocabulary', 'upgrade', 'settings.updates.autoCheck'],
    ['one-edit typo', 'fnot', 'settings.appearance.uiFont'],
    ['long-word typo', 'notificatoins', 'settings.general.sessionNotifications'],
    ['case and whitespace', '  MAKE   TEXT BIGGER  ', 'settings.appearance.uiFontSize'],
    ['punctuation', 'make-text-bigger!', 'settings.appearance.uiFontSize'],
    ['accent normalization', 'typógraphy', 'settings.appearance.uiFont'],
    ['category plus keyword', 'appearance zoom', 'settings.appearance.uiFontSize'],
  ])('returns the intended setting for %s: %s', (_criterion, query, key) => {
    withCatalog('en', catalog => {
      expect(searchSettings(query, catalog).map(item => item.key)).toContain(key)
    })
  })

  it.each([
    ['en', 'make text bigger'], ['en-GB', 'make text bigger'],
    ['es-ES', 'hacer el texto más grande'], ['es-419', 'texto demasiado pequeño'],
    ['fr', 'agrandir le texte'], ['fr-CA', 'texte trop petit'],
    ['ru', 'увеличить текст'], ['uk', 'збільшити текст'],
  ] as const)('finds a localized intent in %s: %s', (locale, query) => {
    withCatalog(locale, catalog => {
      expect(searchSettings(query, catalog).map(item => item.key)).toContain('settings.appearance.uiFontSize')
    })
  })

  it('finds every indexed visible title in every supported locale', () => {
    for (const locale of ['en', 'en-GB', 'es-ES', 'es-419', 'fr', 'fr-CA', 'ru', 'uk'] as const) {
      withCatalog(locale, catalog => {
        for (const item of catalog.filter(item => item.key)) {
          expect(searchSettings(item.label, catalog).map(result => result.key), `${locale}: ${item.label}`).toContain(item.key)
        }
      })
    }
  })

  it('finds plugin pages and section-only results', () => {
    withCatalog('en', catalog => {
      expect(searchSettings('tracker connection', catalog).map(item => item.path)).toContain('/plugin/example/settings/connection')
      expect(searchSettings('Appearance', catalog).some(item => item.path === '/settings/appearance' && !item.key)).toBe(true)
    })
  })

  it('ranks an exact visible title first even when its words occur in other settings', () => {
    withCatalog('en', catalog => {
      expect(searchSettings('UI font size', catalog)[0]?.key).toBe('settings.appearance.uiFontSize')
    })
  })

  it.each(['', '   ', '!!!', 'quantum banana', 'font quantum', 'zoom '.repeat(100)])('avoids false matches for %s', query => {
    withCatalog('en', catalog => expect(searchSettings(query, catalog)).toEqual([]))
  })
})
