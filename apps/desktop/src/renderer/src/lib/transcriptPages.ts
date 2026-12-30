import { readAgentEvents } from '@shared/transcript-history'
import type { Agent, ContentBlock, TranscriptEvent } from '@shared/ipc-contract'
import { toRaw } from 'vue'

type Run = { cwd: string | null; id: string; harness?: string }
export interface Cursor { runs: Run[]; before?: number }
export interface MessageHit { uuid: string; position: number; run: Run }
type Result = Extract<ContentBlock, { type: 'tool_result' }>
const sources = new WeakMap<Result, Run>()

export function historyCursor(agent: Pick<Agent, 'sdkSessionId' | 'transcriptHistory' | 'harnessId'>, cwd: string | null): Cursor {
  const runs: Run[] = (agent.transcriptHistory ?? []).map(segment => ({ cwd, id: segment.sdkSessionId, harness: segment.harnessId }))
  if (agent.sdkSessionId) runs.push({ cwd, id: agent.sdkSessionId, harness: agent.harnessId ?? undefined })
  return { runs }
}

export async function readOlder(cursor: Cursor) {
  const runs = [...cursor.runs]
  let before = cursor.before
  while (runs.length) {
    const run = runs.at(-1)!
    const transcript = await window.agentkeeper.sessions.read(run.cwd, run.id, run.harness, { kind: 'page', before })
    before = transcript?.before
    if (before === undefined) runs.pop()
    if (!transcript?.events.length) continue
    const events = await readAgentEvents({
      sdkSessionId: run.id, harnessId: run.harness, transcriptHistory: [],
    }, run.cwd, async () => transcript)
    for (const event of events) {
      for (const block of event.content) {
        if (block.type === 'tool_result' && block.deferred) sources.set(block, run)
      }
    }
    return { events, cursor: runs.length ? { runs, before } : undefined }
  }
  return { events: [] as TranscriptEvent[], cursor: undefined }
}

export async function findOlder(cursor: Cursor, query: string): Promise<MessageHit[]> {
  const hits: MessageHit[] = []
  for (const run of cursor.runs) {
    const result = await window.agentkeeper.sessions.read(run.cwd, run.id, run.harness, { kind: 'find', query })
    for (const hit of result?.matches ?? []) {
      if (run === cursor.runs.at(-1) && cursor.before !== undefined && hit.position >= cursor.before) break
      hits.push({ ...hit, run })
    }
  }
  return hits
}

export async function fetchOutput(result: Result): Promise<Result> {
  const run = sources.get(toRaw(result))
  if (!run || !result.deferred) return result
  const response = await window.agentkeeper.sessions.read(run.cwd, run.id, run.harness, { kind: 'tool', ...result.deferred })
  const block = response?.events[0]?.content[0]
  if (block?.type !== 'tool_result' || block.tool_use_id !== result.tool_use_id) throw new Error('Tool result unavailable') // i18n-ignore: handled by useToolOutput, which renders a localized error
  return block
}
