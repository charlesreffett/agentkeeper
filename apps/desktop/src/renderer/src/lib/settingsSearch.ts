import entries from './settingsSearchEntries.json'
import type { MessageKey } from '@shared/i18n/messages'

export interface SettingsSearchResult { path: string; label: string; description?: string; section: string; key?: string; keywords?: string[] }
export const settingsSearchEntries = entries as { path: string; key: MessageKey }[]

function normalize(value: string): string {
  // i18n-ignore: Unicode normalization form, not displayed text
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

// Bounded optimal-string-alignment distance includes adjacent transpositions.
// Short words stay exact; longer words allow one or two edits.
function isTypo(query: string, word: string): boolean {
  const limit = query.length >= 8 ? 2 : query.length >= 4 ? 1 : 0
  if (!limit || Math.abs(query.length - word.length) > limit) return false
  const rows: number[][] = [Array.from({ length: word.length + 1 }, (_, i) => i)]
  for (let i = 1; i <= query.length; i++) {
    const row = [i]
    for (let j = 1; j <= word.length; j++) {
      row[j] = Math.min(rows[i - 1]![j]! + 1, row[j - 1]! + 1, rows[i - 1]![j - 1]! + Number(query[i - 1] !== word[j - 1]))
      if (i > 1 && j > 1 && query[i - 1] === word[j - 2] && query[i - 2] === word[j - 1]) {
        row[j] = Math.min(row[j]!, rows[i - 2]![j - 2]! + 1)
      }
    }
    rows.push(row)
  }
  return rows[query.length]![word.length]! <= limit
}

export function searchSettings(query: string, items: SettingsSearchResult[]): SettingsSearchResult[] {
  // Bound fuzzy work even for pasted paragraphs, without truncating a query into a false match.
  if (query.length > 256) return []
  const phrase = normalize(query)
  const terms = phrase.split(' ').filter(Boolean)
  if (!terms.length) return []
  return items.map(item => {
    const label = normalize(item.label)
    const description = normalize(item.description ?? '')
    const section = normalize(item.section)
    const keywords = normalize((item.keywords ?? []).join(' '))
    const words = `${label} ${description} ${section} ${keywords}`.split(' ').filter(Boolean)
    let score = 0
    for (const term of terms) {
      const weight = label.includes(term) ? 100 : description.includes(term) ? 60 : section.includes(term) ? 40 : keywords.includes(term) ? 30 : words.some(word => isTypo(term, word)) ? 10 : 0
      if (!weight) return { item, score: 0 }
      score += weight / terms.length
    }
    // Keep literal matches above vocabulary expansion and fuzzy matches.
    if (label === phrase) score += 500
    else if (label.includes(phrase)) score += 300
    else if (`${label} ${description} ${section}`.includes(phrase)) score += 150
    return { item, score }
  }).filter(result => result.score > 0).sort((a, b) => b.score - a.score).map(result => result.item)
}
