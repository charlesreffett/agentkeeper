export interface QuotedFileMention {
  path: string
  start: number
  end: number
}

export function formatFileMention(filePath: string): string {
  return /[\s"\\]/.test(filePath) ? `@${JSON.stringify(filePath)}` : `@${filePath}`
}

export function parseQuotedFileMentions(text: string): QuotedFileMention[] {
  const mentions: QuotedFileMention[] = []
  for (let start = 0; start < text.length - 2; start++) {
    if (text[start] !== '@' || text[start + 1] !== '"') continue
    if (start > 0 && !/\s/.test(text[start - 1]!)) continue

    let escaped = false
    for (let end = start + 2; end < text.length; end++) {
      const char = text[end]!
      if (escaped) {
        escaped = false
        continue
      }
      if (char === '\\') {
        escaped = true
        continue
      }
      if (char !== '"') continue
      if (end + 1 < text.length && !/\s/.test(text[end + 1]!)) break

      try {
        const filePath = JSON.parse(text.slice(start + 1, end + 1)) as unknown
        if (typeof filePath === 'string' && filePath.length > 0) {
          mentions.push({ path: filePath, start, end: end + 1 })
        }
      } catch {
        // An incomplete quoted mention remains ordinary composer text.
      }
      start = end
      break
    }
  }
  return mentions
}

export function appendQuotedFileReferenceContext(text: string, mentionSource = text): string {
  const paths = [...new Set(parseQuotedFileMentions(mentionSource).map((mention) => mention.path))]
  if (paths.length === 0) return text
  return `${text}\n\nReferenced file paths relative to the session cwd (contents are not included): ${JSON.stringify(paths)}`
}
