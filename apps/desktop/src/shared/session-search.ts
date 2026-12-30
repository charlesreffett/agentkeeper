import type { TranscriptEvent } from './ipc-contract'

export function messageText(event: TranscriptEvent): string {
  if (event.isMeta || event.isSidechain || !['user', 'assistant'].includes(event.kind)) return ''
  return event.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

export function messageSnippet(text: string, needle: string): string | null {
  const index = text.toLowerCase().indexOf(needle)
  if (index < 0) return null
  const start = Math.max(0, index - 70)
  const end = Math.min(text.length, index + needle.length + 130)
  return `${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

export function findMessageMatch(events: TranscriptEvent[], query: string): string | null {
  const needle = query.trim().toLowerCase()
  if (!needle) return null
  for (const event of events) {
    const match = messageSnippet(messageText(event), needle)
    if (match) return match
  }
  return null
}
