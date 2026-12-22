import { OMITTED_CODE, OMITTED_TABLE } from '@shared/speakable'
export type Word = { node: Text; start: number; end: number; text: string }

const SKIP = 'button, [aria-hidden="true"], script, style'
// Same placeholders speakable() uses, so a reading started from the page sounds like one started from the message.
const OMITTED: Record<string, string> = { PRE: OMITTED_CODE, TABLE: OMITTED_TABLE }
const BLOCK = /^(P|LI|H[1-6]|BLOCKQUOTE|DIV|DD|DT|BR)$/
const WORD = /[\p{L}\p{N}]+/gu

function blocks(message: Element) {
  return message.querySelectorAll<HTMLElement>('[data-message-text]')
}

function visit(node: Node, onText: (node: Text) => void, onOmitted: (el: Element, text: string) => void, onBreak: () => void) {
  if (node.nodeType === Node.TEXT_NODE) return onText(node as Text)
  if (!(node instanceof Element) || node.matches(SKIP)) return
  const omitted = OMITTED[node.tagName]
  if (omitted) return onOmitted(node, omitted)
  const block = BLOCK.test(node.tagName)
  if (block) onBreak()
  for (const child of node.childNodes) visit(child, onText, onOmitted, onBreak)
  if (block) onBreak()
}

/** Spoken words of a rendered message, in order, with where each sits in the page. */
export function messageWords(message: Element): Word[] {
  const words: Word[] = []
  for (const block of blocks(message)) {
    visit(block, (node) => {
      for (const m of node.data.matchAll(WORD)) {
        words.push({ node, start: m.index, end: m.index + m[0].length, text: m[0].toLowerCase() })
      }
    }, () => {}, () => {})
  }
  return words
}

export function wordsOf(text: string) {
  return [...text.matchAll(WORD)].map((m) => m[0].toLowerCase())
}

/** Index of the first word at or after a point in the message. */
export function wordIndexAt(words: Word[], node: Node, offset: number) {
  const point = document.createRange()
  point.setStart(node, offset)
  const index = words.findIndex((w) => point.comparePoint(w.node, w.end) >= 0)
  return index < 0 ? words.length : index
}

/** The message's readable text from a point to its end, starting at the beginning of the word the point is in. */
export function textFrom(message: Element, node: Node, offset: number) {
  const from = document.createRange()
  if (node.nodeType === Node.TEXT_NODE) {
    const data = (node as Text).data
    while (offset > 0 && /[\p{L}\p{N}]/u.test(data[offset - 1]!)) offset--
  }
  from.setStart(node, offset)
  let text = ''
  for (const block of blocks(message)) {
    visit(block, (t) => {
      if (t === node) text += t.data.slice(offset)
      else if (from.comparePoint(t, t.length) >= 0) text += t.data
    }, (el, omitted) => {
      if (from.comparePoint(el, el.childNodes.length) >= 0) text += omitted
    }, () => {
      text += '\n'
    })
    text += '\n'
  }
  return text
}

/**
 * Finds a spoken chunk among the page's words, searching forward from `cursor`.
 * Spoken text is a cleaned-up version of the markdown (shortened links and paths,
 * omitted code), so this anchors on the chunk's opening and closing words rather
 * than requiring every word to match.
 */
export function matchChunk(words: Word[], chunk: string[], cursor: number): { start: number; end: number } | null {
  if (!chunk.length) return null
  const at = (i: number, from: number, n: number) => {
    for (let k = 0; k < n; k++) if (words[i + k]?.text !== chunk[from + k]) return false
    return true
  }
  const find = (from: number, n: number, lo: number, hi: number) => {
    for (let i = lo; i <= Math.min(hi, words.length - n); i++) if (at(i, from, n)) return i
    return -1
  }
  const window = chunk.length + 40
  let start = -1
  for (let n = Math.min(3, chunk.length); n >= 1 && start < 0; n--) start = find(0, n, cursor, cursor + window)
  if (start < 0) return null
  let end = -1
  for (let n = Math.min(2, chunk.length); n >= 1 && end < 0; n--) {
    // Speech is made from the page and only drops words, so its end cannot come early.
    const hit = find(chunk.length - n, n, Math.max(start, start + chunk.length - n - 2), start + window)
    if (hit >= 0) end = hit + n - 1
  }
  if (end < 0) end = Math.min(words.length - 1, start + chunk.length - 1)
  return { start, end }
}
