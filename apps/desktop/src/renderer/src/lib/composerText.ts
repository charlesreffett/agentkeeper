export function insertDictation(el: HTMLTextAreaElement, value: string) {
  const before = el.value.slice(0, el.selectionStart)
  const after = el.value.slice(el.selectionEnd)
  const insertion = (/\S$/.test(before) ? ' ' : '') + value + (/^\w/.test(after) ? ' ' : '')
  el.setRangeText(insertion, el.selectionStart, el.selectionEnd, 'end')
}

export function appendQuote(draft: string, quote: string, reply: string): string {
  const excerpt = quote.split(/\r?\n/).map(line => `> ${line}`).join('\n')
  return draft + (draft ? '\n\n' : '') + excerpt + '\n\n' + reply.trim()
}
