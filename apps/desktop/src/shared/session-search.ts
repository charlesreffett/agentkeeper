import type { TranscriptEvent } from './ipc-contract'

export function findMessageMatch(events: TranscriptEvent[], query: string): string | null {
  const needle = query.trim().toLowerCase()
  if (!needle) return null
  for (const event of events) {
    if (event.isMeta || event.isSidechain || !['user', 'assistant'].includes(event.kind)) continue
    const text = event.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
    const index = text.toLowerCase().indexOf(needle)
    if (index < 0) continue
    const start = Math.max(0, index - 70)
    const end = Math.min(text.length, index + needle.length + 130)
    return `${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
  }
  return null
}
