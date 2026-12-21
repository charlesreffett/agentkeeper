import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initDb, getDb } from './db'
import { sessions } from './db/schema'
import { addReviewNote, composeReviewNotes, listReviewNotes, setReviewNoteStatus } from './review-notes'
import { anchorReviewNote } from '../shared/review-note-anchors'

it('round-trips drafts, composes a message and retains sent, addressed, and reopened feedback', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'review-test-'))
  try {
    await initDb(directory)
    getDb().insert(sessions).values({ localId: 'session', projectPath: directory, startedAt: 1, lastActivityAt: 1 }).run()
    const note = await addReviewNote({ sessionLocalId: 'session', agentLocalId: null, worktreePath: directory, source: { kind: 'uncommitted' }, file: 'test.ts', startLine: 1, endLine: 1, side: 'new', snippet: 'return 1', body: 'Please handle zero.' })
    expect(composeReviewNotes('session', [note.id])).toContain('test.ts:L1-1 (new)\n> return 1\n\nPlease handle zero.')
    expect(listReviewNotes('session')[0]?.status).toBe('draft')
    setReviewNoteStatus('session', note.id, 'sent')
    expect(listReviewNotes('session')[0]?.sentAt).toBeTypeOf('number')
    setReviewNoteStatus('session', note.id, 'addressed')
    expect(listReviewNotes('session')[0]?.status).toBe('addressed')
    setReviewNoteStatus('session', note.id, 'reopened')
    expect(listReviewNotes('session')[0]?.status).toBe('reopened')
    expect(composeReviewNotes('session', [note.id])).toContain('Please handle zero.')
    expect(listReviewNotes('session')).toHaveLength(1)
    expect(anchorReviewNote(note, [])).toEqual({ line: 1, outdated: true })
    expect(anchorReviewNote(note, [{ file: 'test.ts', oldFile: null, status: 'M', binary: false, renamed: false, truncated: false, additions: 1, deletions: 0, hunks: [{ header: '', lines: [{ text: 'return 1', kind: 'add', oldLine: null, newLine: 7 }] }] }])).toEqual({ line: 7, outdated: false })
  } finally { rmSync(directory, { recursive: true, force: true }) }
})
