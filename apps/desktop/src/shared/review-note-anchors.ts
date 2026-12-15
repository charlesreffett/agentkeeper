import type { DiffFile, ReviewNote } from './diffs'
export function anchorReviewNote(note: ReviewNote, files: DiffFile[]): { line: number; outdated: boolean } {
  const file = files.find(file => file.file === note.file || file.oldFile === note.file)
  const needle = note.snippet.split('\n')
  const matches: number[] = []
  for (const hunk of file?.hunks ?? []) {
    const lines = hunk.lines.filter(line => note.side === 'old' ? line.oldLine !== null : line.newLine !== null)
    for (let i = 0; i <= lines.length - needle.length; i++) {
      if (needle.every((text, j) => lines[i + j]!.text === text)) matches.push((note.side === 'old' ? lines[i]!.oldLine : lines[i]!.newLine)!)
    }
  }
  const match = matches.includes(note.startLine) ? note.startLine : matches.length === 1 ? matches[0] : undefined
  return { line: match ?? note.startLine, outdated: match === undefined }
}
