import type { Attachment } from '@shared/ipc-contract'

interface ComposerPayload { text: string; attachments: Attachment[] }

/** Sending trims the text, so surrounding whitespace does not count as an edit. */
export function samePayload(a: ComposerPayload, b: ComposerPayload): boolean {
  return a.text.trim() === b.text.trim() &&
    a.attachments.length === b.attachments.length &&
    a.attachments.every((attachment, index) => {
      const other = b.attachments[index]!
      return attachment.name === other.name &&
        attachment.mimeType === other.mimeType &&
        attachment.content === other.content
    })
}

/** The part of a field that live dictation owns and keeps rewriting. */
export class DictationRange {
  private range?: { start: number; end: number; original: string }

  get active() { return this.range !== undefined }

  write(el: HTMLTextAreaElement, value: string) {
    const first = !this.range
    const { start, end, original } = this.range ?? {
      start: el.selectionStart,
      end: el.selectionEnd,
      original: el.value.slice(el.selectionStart, el.selectionEnd),
    }
    const insertion = (/\S$/.test(el.value.slice(0, start)) ? ' ' : '') + value +
      (/^\w/.test(el.value.slice(end)) ? ' ' : '')
    this.replace(el, start, end, insertion, first)
    this.range = { start, end: start + insertion.length, original }
  }

  /** Follow an edit made outside the range. False means the edit touched it. */
  rebase(before: string, after: string): boolean {
    if (!this.range) return true
    const limit = Math.min(before.length, after.length)
    let prefix = 0
    while (prefix < limit && before[prefix] === after[prefix]) prefix++
    if (prefix >= this.range.end) return true
    let suffix = 0
    while (suffix < limit && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++
    if (before.length - suffix > this.range.start) return false
    const delta = after.length - before.length
    this.range.start += delta
    this.range.end += delta
    return true
  }

  release() { this.range = undefined }

  discard(el: HTMLTextAreaElement): boolean {
    if (!this.range) return false
    const { start, end, original } = this.range
    this.replace(el, start, end, original, false)
    this.release()
    return true
  }

  private replace(el: HTMLTextAreaElement, start: number, end: number, value: string, toEnd: boolean) {
    const last = start + value.length
    const move = (at: number) => toEnd ? last : at >= end ? at + last - end : Math.min(at, start)
    const from = move(el.selectionStart), to = move(el.selectionEnd)
    el.setRangeText(value, start, end)
    el.setSelectionRange(from, to)
  }
}

export function appendQuote(draft: string, quote: string, reply: string): string {
  const excerpt = quote.split(/\r?\n/).map(line => `> ${line}`).join('\n')
  return draft + (draft ? '\n\n' : '') + excerpt + '\n\n' + reply.trim()
}
