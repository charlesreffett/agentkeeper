import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { t } from './translate'
import { getDb } from './db'
import { agents, reviewNotes, sessions } from './db/schema'
import type { NewReviewNote, ReviewNote } from '../shared/diffs'
export function listReviewNotes(sessionLocalId: string): ReviewNote[] {
  return getDb().select().from(reviewNotes).where(eq(reviewNotes.sessionLocalId, sessionLocalId)).orderBy(asc(reviewNotes.createdAt)).all()
}
export async function addReviewNote(input: NewReviewNote): Promise<ReviewNote> {
  if (!input.body.trim() || input.body.length > 20_000 || !input.snippet || input.snippet.length > 100_000 || !Number.isInteger(input.startLine) || input.startLine < 1 || !Number.isInteger(input.endLine) || input.endLine < input.startLine || !['old', 'new'].includes(input.side)) throw new Error(t('errors.diffs.invalidNote'))
  const session = getDb().select().from(sessions).where(eq(sessions.localId, input.sessionLocalId)).get()
  const worktreePath = await realpath(input.worktreePath)
  const sessionPath = session?.worktreePath ?? session?.projectPath
  if (!sessionPath || await realpath(sessionPath) !== worktreePath) throw new Error(t('errors.diffs.noteWrongWorktree'))
  if (input.agentLocalId) {
    const agent = getDb().select().from(agents).where(eq(agents.localId, input.agentLocalId)).get()
    if (agent?.sessionLocalId !== input.sessionLocalId) throw new Error(t('errors.diffs.noteWrongAgent'))
  }
  const note: ReviewNote = { ...input, worktreePath, id: randomUUID(), status: 'draft', createdAt: Date.now(), sentAt: null }
  getDb().insert(reviewNotes).values(note).run()
  return note
}
export function setReviewNoteStatus(sessionLocalId: string, id: string, status: ReviewNote['status']): void {
  if (!['draft', 'sent', 'addressed', 'reopened', 'resolved', 'archived'].includes(status)) throw new Error(t('errors.diffs.invalidNote'))
  getDb().update(reviewNotes).set({ status, ...(status === 'sent' ? { sentAt: Date.now() } : {}) }).where(and(eq(reviewNotes.id, id), eq(reviewNotes.sessionLocalId, sessionLocalId))).run()
}
export function composeReviewNotes(sessionLocalId: string, ids: string[]): string {
  if (!ids.length) throw new Error(t('errors.diffs.noNotesSelected'))
  const notes = getDb().select().from(reviewNotes).where(and(eq(reviewNotes.sessionLocalId, sessionLocalId), inArray(reviewNotes.status, ['draft', 'reopened']), inArray(reviewNotes.id, ids))).orderBy(asc(reviewNotes.createdAt)).all()
  if (notes.length !== new Set(ids).size) throw new Error(t('errors.diffs.notesChanged'))
  return notes.map(note => `${note.file}:L${note.startLine}-${note.endLine} (${note.side})\n${note.snippet.slice(0, 2000).split('\n').map(line => `> ${line}`).join('\n')}\n\n${note.body}`).join('\n\n---\n\n')
}
