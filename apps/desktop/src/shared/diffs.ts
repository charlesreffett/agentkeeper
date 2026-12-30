export type DiffSource = { kind: 'turn'; agent: string; turn: number } | { kind: 'uncommitted' } | { kind: 'branch'; base?: string } | { kind: 'commit'; sha: string } | { kind: 'range'; base: string; head: string }
export interface DiffLine { kind: 'context' | 'add' | 'delete'; text: string; oldLine: number | null; newLine: number | null }
export interface DiffHunk { header: string; lines: DiffLine[] }
export interface DiffFile { file: string; oldFile: string | null; status: string; renamed: boolean; binary: boolean; additions: number; deletions: number; truncated: boolean; hunks: DiffHunk[] }
/** File paths start at the repository root; `prefix` is the worktree's folder in it, such as `apps/web/`. */
export interface DiffResult { prefix: string; files: DiffFile[]; additions: number; deletions: number; truncated: boolean }
export interface DiffCommit { sha: string; subject: string; timestamp: number }
export interface TurnSnapshot { agentLocalId: string; turn: number; worktreePath: string; startRef: string | null; endRef: string | null; startedAt: number; endedAt: number | null; otherWritersDetected: boolean; skipReason: string | null }
export interface ReviewNote {
  id: string; sessionLocalId: string; agentLocalId: string | null; worktreePath: string; source: DiffSource; file: string; startLine: number; endLine: number; side: 'old' | 'new'; snippet: string; body: string; status: 'draft' | 'sent' | 'addressed' | 'reopened' | 'resolved' | 'archived'; createdAt: number; sentAt: number | null
}
export type NewReviewNote = Omit<ReviewNote, 'id' | 'status' | 'createdAt' | 'sentAt'>

/** Harnesses stamp a message when they log it, which can be seconds after its
 * turn began, so transcript turns pair with the snapshot they overlap most. */
export function findTurnSnapshot(turns: TurnSnapshot[], agentLocalId: string, startedAt: number | null, endedAt: number | null): TurnSnapshot | undefined {
  if (startedAt === null) return undefined
  let best: TurnSnapshot | undefined
  let bestOverlap = -1
  for (const turn of turns) {
    if (turn.agentLocalId !== agentLocalId) continue
    const overlap = Math.min(turn.endedAt ?? Infinity, endedAt ?? Infinity) - Math.max(turn.startedAt, startedAt)
    if (overlap > bestOverlap) { best = turn; bestOverlap = overlap }
  }
  return best
}
