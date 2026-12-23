import type { ContentBlock } from './ipc-contract'
// Spoken in place of content that doesn't read well aloud; speech is English-only for now.
export const OMITTED_CODE = ' Code block omitted. ' // i18n-ignore: spoken placeholder
export const OMITTED_TABLE = ' Table omitted. ' // i18n-ignore: spoken placeholder
type SpeechEvent = { kind: string; content: ContentBlock[]; isSidechain?: boolean; partial?: boolean }
export function speakable(event: SpeechEvent): string[] {
  if (event.kind !== 'assistant' || event.isSidechain || event.partial) return []
  const prose = event.content
    .flatMap((b) => (b.type === 'text' ? [b.text] : []))
    .join('\n')
    .replace(/^\s*(```|~~~)[^\n]*\n[\s\S]*?(?:^\s*\1[^\n]*|$(?![\s\S]))/gm, OMITTED_CODE)
    .replace(/^.*\|.*\n[ |:-]*---[ |:-]*(?:\n.*\|.*)*/gm, OMITTED_TABLE)
    .replace(/!\[.*?\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/([^/\s]+)(?:\/[^\s]*?)(?=[.,!?]?(?:\s|$))/g, '$1')
    .replace(/(?:[\w.~:-]+[\\/]){2,}([\w.-]+)/g, '$1')
    .replace(/^\s*(?:#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/\*+|`+|__|~~/g, '')
  return speechChunks(prose)
}

// Selections already contain rendered text, including any explicitly selected code.
export function speechChunks(text: string): string[] {
  const prose = text.replace(/\s+/g, ' ').trim()
  if (!prose) return []
  const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' })
  return [...sentences.segment(prose)]
    .flatMap(({ segment }) => segment.trim().match(/.{1,400}(?:\s|$)|.{400}/gu) ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
}
