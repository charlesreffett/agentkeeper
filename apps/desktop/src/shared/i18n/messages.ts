import { createI18n, type NamedValue } from 'vue-i18n'
import common from './locales/en/common.json'
import native from './locales/en/native.json'
import settings from './locales/en/settings.json'
import shell from './locales/en/shell.json'
import sessions from './locales/en/sessions.json'
import planner from './locales/en/planner.json'
import agencies from './locales/en/agencies.json'
import commands from './locales/en/commands.json'
import skills from './locales/en/skills.json'
import usage from './locales/en/usage.json'
import plugins from './locales/en/plugins.json'
import errors from './locales/en/errors.json'
import harness from './locales/en/harness.json'
import projectActions from './locales/en/projectActions.json'
import environments from './locales/en/environments.json'
import { LOCALE_DEFINITIONS, PSEUDO_LOCALE, fallbackChain, isLocaleId, type LocaleId, type UiLocale } from './locales'
import { createPluralRule } from './plural'
import { pseudoCatalog } from './pseudo'

/** English is the source of truth; every other catalog mirrors these keys. */
export const EN_MESSAGES = { common, native, settings, shell, sessions, planner, agencies, commands, skills, usage, plugins, errors, harness, projectActions, environments }
export type MessageSchema = typeof EN_MESSAGES

type Leaves<T, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : Leaves<T[K], `${Prefix}${K}.`>
}[keyof T & string]

/** Every translatable key, e.g. `native.menu.edit.copy`. Unknown keys fail typecheck. */
export type MessageKey = Leaves<MessageSchema>


type Catalog = Record<string, unknown>

const modules = import.meta.glob<Catalog>('./locales/*/*.json', { eager: true, import: 'default' })

/** Catalogs keyed by directory (`en`, `es`, `es-419`, …), then namespace. */
export const CATALOGS: Record<string, Record<string, Catalog>> = {}
for (const [file, catalog] of Object.entries(modules)) {
  const match = file.match(/\/locales\/([^/]+)\/([^/]+)\.json$/)
  if (!match) continue
  const [, dir, namespace] = match as unknown as [string, string, string]
  ;(CATALOGS[dir] ??= {})[namespace] = catalog
}

/**
 * A variant ships once its own directory exists. Spanish has no selectable
 * base, so `es-ES` and `es-419` each need an overlay directory, even if empty.
 */
export const SHIPPED_LOCALES: LocaleId[] = (Object.keys(LOCALE_DEFINITIONS) as LocaleId[])
  .filter((id) => Boolean(CATALOGS[id]) && Boolean(CATALOGS[LOCALE_DEFINITIONS[id].base]))

export function isUiLocale(value: unknown, allowPseudo: boolean): value is UiLocale {
  if (value === PSEUDO_LOCALE) return allowPseudo
  return isLocaleId(value) && SHIPPED_LOCALES.includes(value)
}

export function buildMessages(includePseudo: boolean): Record<string, Catalog> {
  const messages: Record<string, Catalog> = { ...CATALOGS, en: EN_MESSAGES }
  if (includePseudo) messages[PSEUDO_LOCALE] = pseudoCatalog(EN_MESSAGES)
  return messages
}

export function buildFallbackLocales(): Record<string, string[]> {
  const fallback: Record<string, string[]> = { default: ['en'], [PSEUDO_LOCALE]: ['en'] }
  for (const id of Object.keys(LOCALE_DEFINITIONS) as LocaleId[]) fallback[id] = fallbackChain(id).slice(1)
  return fallback
}

export function buildPluralRules(): Record<string, (choice: number, choicesLength: number) => number> {
  const rules: Record<string, (choice: number, choicesLength: number) => number> = {}
  for (const dir of new Set([...Object.keys(CATALOGS), ...Object.keys(LOCALE_DEFINITIONS)])) rules[dir] = createPluralRule(dir)
  rules[PSEUDO_LOCALE] = createPluralRule('en')
  return rules
}

export interface AppI18nOptions {
  locale: UiLocale
  includePseudo: boolean
  /** Warn about missing keys; off in packaged builds. */
  development: boolean
}

export function createAppI18n({ locale, includePseudo, development }: AppI18nOptions) {
  return createI18n<[MessageSchema], string, false>({
    legacy: false,
    locale,
    fallbackLocale: buildFallbackLocales(),
    messages: buildMessages(includePseudo) as Record<string, MessageSchema>,
    pluralRules: buildPluralRules(),
    missingWarn: development,
    fallbackWarn: false,
    warnHtmlMessage: false,
  })
}

export type Translate = (key: MessageKey, named?: NamedValue, plural?: number) => string

/**
 * Typed `t()`: unknown keys fail typecheck. `plural` picks the branch of a
 * `one | other` message and is also available to it as `{count}`.
 */
export function bindTranslate(getI18n: () => ReturnType<typeof createAppI18n>): Translate {
  return (key, named = {}, plural) => {
    const global = getI18n().global
    return plural === undefined ? global.t(key, named) : global.t(key, { count: plural, ...named }, plural)
  }
}
