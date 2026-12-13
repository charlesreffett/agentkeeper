import { createI18n } from 'vue-i18n'
import { pluralCategories } from './plural'
import { splitBranches } from './pseudo'

type Tree = Record<string, unknown>
export type Catalogs = Record<string, Record<string, Tree>>

/** Base catalogs carry every key; overlays carry only regional differences. */
const BASE_DIRS = new Set(['en', 'ru', 'uk', 'es', 'fr'])
const OVERLAY_BASE: Record<string, string> = { 'en-GB': 'en', 'es-ES': 'es', 'es-419': 'es', 'fr-CA': 'fr' }
// In these languages CLDR `many` covers only millions and exponent forms, so
// a translator may skip that branch and let `other` cover it.
const RARE_MANY = new Set(['es', 'fr', 'it', 'pt', 'ca'])

function flatten(tree: Tree, prefix = '', out = new Map<string, string>()): Map<string, string> {
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') out.set(path, value)
    else if (value && typeof value === 'object') flatten(value as Tree, path, out)
  }
  return out
}

export function flattenCatalog(namespaces: Record<string, Tree>): Map<string, string> {
  const out = new Map<string, string>()
  for (const [namespace, tree] of Object.entries(namespaces)) flatten(tree, namespace, out)
  return out
}

function placeholders(message: string): string[] {
  return [...message.matchAll(/\{\s*([A-Za-z_$][\w$]*)\s*\}/g)].map((m) => m[1]!).sort()
}

function allowedBranchCounts(dir: string): number[] {
  const language = dir.split('-')[0]!
  const full = pluralCategories(language).length
  return RARE_MANY.has(language) ? [full, full - 1] : [full]
}

function compileError(message: string): string | null {
  const i18n = createI18n({ legacy: false, locale: 'x', messages: { x: { m: message } }, missingWarn: false, fallbackWarn: false })
  try {
    i18n.global.t('m', {}, 2)
    return null
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

export interface CatalogCheckOptions {
  /** Keys that intentionally stay in English, per catalog directory. */
  untranslatedAllowlist?: Record<string, string[]>
}

export function checkCatalogs(catalogs: Catalogs, options: CatalogCheckOptions = {}): string[] {
  const problems: string[] = []
  const english = catalogs['en']
  if (!english) return ['missing en catalog']
  const en = flattenCatalog(english)
  const flat = new Map(Object.entries(catalogs).map(([dir, namespaces]) => [dir, flattenCatalog(namespaces)]))

  for (const [dir, messages] of flat) {
    const base = BASE_DIRS.has(dir) ? null : OVERLAY_BASE[dir]
    if (!BASE_DIRS.has(dir) && !base) {
      problems.push(`${dir}: unknown catalog directory`)
      continue
    }
    const reference = base ? flat.get(base) : en
    if (!reference) {
      problems.push(`${dir}: overlay has no ${base} base catalog`)
      continue
    }
    if (!base && dir !== 'en') {
      for (const key of en.keys()) if (!messages.has(key)) problems.push(`${dir}: missing ${key}`)
    }
    const allowlist = new Set(options.untranslatedAllowlist?.[dir] ?? [])
    for (const [key, message] of messages) {
      const source = reference.get(key)
      if (source === undefined) {
        problems.push(`${dir}: unknown key ${key}`)
        continue
      }
      const error = compileError(message)
      if (error) problems.push(`${dir}: ${key} does not compile: ${error}`)
      if (dir === 'en') {
        const branches = splitBranches(message).length
        if (branches > 1 && branches !== 2) problems.push(`en: ${key} has ${branches} plural branches; English uses one | other`)
        continue
      }
      const sourceBranches = splitBranches(source)
      const messageBranches = splitBranches(message)
      if (sourceBranches.length === 1) {
        if (placeholders(message).join() !== placeholders(source).join()) {
          problems.push(`${dir}: ${key} placeholders {${placeholders(message).join(', ')}} differ from {${placeholders(source).join(', ')}}`)
        }
      } else {
        for (let i = 0; i < messageBranches.length; i++) {
          const expected = placeholders(sourceBranches[i === 0 ? 0 : 1]!)
          const actual = placeholders(messageBranches[i]!)
          if (actual.join() !== expected.join()) {
            problems.push(`${dir}: ${key} branch ${i + 1} placeholders {${actual.join(', ')}} differ from {${expected.join(', ')}}`)
          }
        }
      }
      if (splitBranches(en.get(key) ?? '').length > 1) {
        const branches = messageBranches.length
        const allowed = allowedBranchCounts(dir)
        if (!allowed.includes(branches)) problems.push(`${dir}: ${key} has ${branches} plural branches; expected ${allowed.join(' or ')}`)
      }
      if (base && message === source) problems.push(`${dir}: ${key} repeats the ${base} text; delete it from the overlay`)
      if (!base && message === source && /[A-Za-z]{2}/.test(message) && !allowlist.has(key)) {
        problems.push(`${dir}: ${key} is still English; translate it or add it to the untranslated allowlist`)
      }
    }
  }
  return problems
}
