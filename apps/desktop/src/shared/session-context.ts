import type { ActivityDigest } from './transcript-history'

export interface ContextNotes {
  summary: string
  pins: string[]
  images: string[]
  captions: Record<string, string>
  search: boolean
}

export interface ContextPreview {
  agencyMode?: 'solo' | 'team'
  role?: string
  revision: string
  notes: ContextNotes
  suggested: string
  objective: string
  recent: string
  omitted: number
  activity?: ActivityDigest
  sources: string[]
  images: Array<{ digest: string; name: string; mime: string; size: number; source: string }>
  missing: number
  updated: number | null
  permission: string
  imageInput: boolean
  held: boolean
  pendingImages: string[]
  budget: number
}

export type ContextChoice = ContextNotes & { revision: string }

export function contextText(notes: ContextNotes): string {
  return [
    notes.summary.trim(),
    ...notes.pins.map(line => 'Pinned: ' + line),
    ...notes.images.map(id => notes.captions[id] ? 'Image description: ' + notes.captions[id] : ''),
  ].filter(Boolean).join('\n')
}

// Keep verbatim evidence rather than generating new claims from a transcript.
export function suggestSummary(lines: string[]): string {
  const decisions = lines.filter(line => /\b(decid\w*|because|instead|avoid|must|require\w*|agreed|reject\w*|prefer\w*|chose|should|never)\b/i.test(line))
  const progress = lines.filter(line => /\b(done|fixed|completed|implemented|tests?|failed|remaining|next|blocked|todo|added|changed)\b/i.test(line))
  const selected = new Set<string>()
  function section(title: string, items: string[], count: number) {
    const excerpts = items.filter(item => !selected.has(item)).slice(-count).map(line => {
      selected.add(line)
      return line.length > 350 ? line.slice(0, 349) + '…' : line
    })
    return excerpts.length ? [title, ...excerpts].join('\n') : ''
  }
  return [
    section('Requirements and decisions', decisions, 6),
    section('Progress and open work', progress, 5),
    section('Recent conversation', lines, 2),
  ].filter(Boolean).join('\n\n')
}
