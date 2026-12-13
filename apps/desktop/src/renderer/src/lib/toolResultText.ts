import type { ContentBlock } from '@shared/ipc-contract'
import { formatters } from '@/i18n'

export function toolResultText(block: Extract<ContentBlock, { type: 'tool_result' }>): string {
  const c = block.content
  if (typeof c === 'string') return c
  if (Array.isArray(c)) {
    const texts: string[] = []
    for (const item of c) {
      if (!item || typeof item !== 'object') continue
      const o = item as Record<string, unknown>
      if (o['type'] === 'text' && typeof o['text'] === 'string') texts.push(o['text'])
      else if (o['type'] === 'image') texts.push('[image]')
      else texts.push(JSON.stringify(o))
    }
    return texts.join('\n')
  }
  if (c === null || c === undefined) return ''
  try {
    return JSON.stringify(c, null, 2)
  } catch {
    return String(c)
  }
}

export function formatElapsed(ms: number): string {
  if (ms < 1000) {
    const seconds = Math.max(1, Math.round(ms / 100)) / 10
    return formatters.value.number(seconds, { style: 'unit', unit: 'second', unitDisplay: 'narrow' })
  }
  const seconds = Math.floor(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  return minutes ? formatters.value.duration({ minutes, seconds: seconds % 60 }) : formatters.value.duration({ seconds })
}
