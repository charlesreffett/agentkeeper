import { describe, expect, it } from 'vitest'
import { checkCatalogs } from './catalog-check'
import { bindTranslate, CATALOGS, createAppI18n, SHIPPED_LOCALES } from './messages'
import untranslatedAllowlist from './untranslated-allowlist.json'

describe('shipped catalogs', () => {
  it('have full key parity, matching placeholders, complete plurals, and compile', () => {
    expect(checkCatalogs(CATALOGS, { untranslatedAllowlist })).toEqual([])
  })

  it('ships English, Russian, Ukrainian, Spanish, and French', () => {
    expect(SHIPPED_LOCALES).toContain('en')
    expect(SHIPPED_LOCALES).toContain('en-GB')
    expect(SHIPPED_LOCALES).toContain('ru')
    expect(SHIPPED_LOCALES).toContain('uk')
    expect(SHIPPED_LOCALES).toContain('es-ES')
    expect(SHIPPED_LOCALES).toContain('es-419')
    expect(SHIPPED_LOCALES).toContain('fr')
    expect(SHIPPED_LOCALES).toContain('fr-CA')
  })

  it('uses British overrides and falls back to English for other messages', () => {
    const i18n = createAppI18n({ locale: 'en-GB', includePseudo: false, development: false })
    const t = bindTranslate(() => i18n)
    expect(t('settings.appearance.colorScheme')).toBe('Colour scheme')
    expect(t('settings.appearance.customized', {}, 2)).toBe('2 customised')
    expect(t('native.menu.window.minimize')).toBe('Minimise')
    expect(t('common.action.save')).toBe('Save')
  })

  it('uses Spanish regional wording and falls back to the shared Spanish catalog', () => {
    const spain = createAppI18n({ locale: 'es-ES', includePseudo: false, development: false })
    const latinAmerica = createAppI18n({ locale: 'es-419', includePseudo: false, development: false })
    const es = bindTranslate(() => spain)
    const latam = bindTranslate(() => latinAmerica)
    expect(es('settings.appearance.colorScheme')).toBe('Combinación de colores')
    expect(latam('settings.appearance.colorScheme')).toBe('Esquema de colores')
    expect(es('common.action.save')).toBe('Guardar')
    expect(latam('common.action.save')).toBe('Guardar')
  })

  it('uses French typography and Québec punctuation in the fr-CA overlay', () => {
    const france = bindTranslate(() => createAppI18n({ locale: 'fr', includePseudo: false, development: false }))
    const quebec = bindTranslate(() => createAppI18n({ locale: 'fr-CA', includePseudo: false, development: false }))
    expect(france('native.dialog.openExternal.title')).toBe('Ouvrir le lien externe\u202f?')
    expect(quebec('native.dialog.openExternal.title')).toBe('Ouvrir le lien externe?')
    expect(france('settings.language.preview', { sample: 'x' })).toBe('Aperçu\u00a0: x')
    expect(quebec('settings.language.preview', { sample: 'x' })).toBe('Aperçu\u00a0: x')
  })

  it.each([
    ['ru', 'Сохранить', ['1 новое сообщение', '2 новых сообщения', '5 новых сообщений']],
    ['uk', 'Зберегти', ['1 нове повідомлення', '2 нові повідомлення', '5 нових повідомлень']],
    ['es-ES', 'Guardar', ['1 mensaje nuevo', '2 mensajes nuevos', '5 mensajes nuevos']],
    ['es-419', 'Guardar', ['1 mensaje nuevo', '2 mensajes nuevos', '5 mensajes nuevos']],
    ['fr', 'Enregistrer', ['1 nouveau message', '2 nouveaux messages', '5 nouveaux messages']],
    ['fr-CA', 'Enregistrer', ['1 nouveau message', '2 nouveaux messages', '5 nouveaux messages']],
  ] as const)('renders %s messages and plural forms', (locale, save, messages) => {
    const i18n = createAppI18n({ locale, includePseudo: false, development: false })
    const t = bindTranslate(() => i18n)
    expect(t('common.action.save')).toBe(save)
    expect([1, 2, 5].map(count => t('sessions.live.newMessages', {}, count))).toEqual(messages)
  })
})

describe('checkCatalogs', () => {
  const en = { common: { save: 'Save', files: '{count} file | {count} files', hello: 'Hello {name}' } }

  it('reports missing keys, placeholder drift, plural branch counts, and leftover English', () => {
    const problems = checkCatalogs({
      en,
      ru: { common: { save: 'Save', files: '{count} файл | {count} файла', hello: 'Привет {nom}' } },
    })
    expect(problems).toEqual([
      'ru: common.save is still English; translate it or add it to the untranslated allowlist',
      'ru: common.files has 2 plural branches; expected 4',
      'ru: common.hello placeholders {nom} differ from {name}',
    ])
  })

  it('lets French skip the rare many branch', () => {
    const fr = { common: { save: 'Enregistrer', files: '{count} fichier | {count} fichiers', hello: 'Bonjour {name}' } }
    expect(checkCatalogs({ en, fr })).toEqual([])
  })

  it('checks placeholders within each plural branch', () => {
    const en = { common: { files: '{count} file | {count} files' } }
    const ru = { common: { files: '{count} файл | {count} файла | {count} файлов | файлов' } }
    expect(checkCatalogs({ en, ru })).toEqual([
      'ru: common.files branch 4 placeholders {} differ from {count}',
    ])
  })

  it('requires overlays to hold only keys that exist and differ from their base', () => {
    const fr = { common: { save: 'Enregistrer', files: '{count} fichier | {count} fichiers', hello: 'Bonjour {name}' } }
    expect(checkCatalogs({ en, fr, 'fr-CA': { common: { save: 'Enregistrer', extra: 'x' } } })).toEqual([
      'fr-CA: common.save repeats the fr text; delete it from the overlay',
      'fr-CA: unknown key common.extra',
    ])
  })

  it('reports messages that do not compile', () => {
    expect(checkCatalogs({ en: { common: { email: 'Write to user@example.com' } } })[0]).toMatch(/does not compile/)
  })
})
