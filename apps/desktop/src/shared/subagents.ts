import type { ContentBlock, LiveSessionStatus, TranscriptEvent } from './ipc-contract'

export function isClaudeSubagentCall(block: ContentBlock): block is Extract<ContentBlock, { type: 'tool_use' }> {
  return block.type === 'tool_use' && (block.name === 'Agent' || block.name === 'Task')
}

/** Work a Claude subagent did. It arrives in the stream of the agent that started it. */
export function isSubagentEvent(event: TranscriptEvent): boolean {
  return event.isSidechain && !!event.parentToolUseId
}

/** A subagent's prompt comes from the agent that started it, not from the user. */
export function asSubagentEvent(event: TranscriptEvent): TranscriptEvent {
  const prompt = event.kind === 'user' && !event.isMeta && event.content.length > 0 && !event.content.every((block) => block.type === 'tool_result')
  return { ...event, isSidechain: true, ...(prompt ? { kind: 'system', role: 'system', systemSubtype: 'delegated-task' } : {}) }
}

/** The stream misses what happened before the app started and the prompt of a background
 *  agent. The saved file can lag behind the stream. Both use the same ids. */
export function mergeSubagentEvents(saved: TranscriptEvent[], live: TranscriptEvent[]): TranscriptEvent[] {
  const known = new Set(saved.map((event) => event.uuid))
  return [...saved, ...live.filter((event) => !known.has(event.uuid))]
}

/** `stream` is everything from the agent that started it, and `status` is that agent's. */
export function subagentStatus(stream: TranscriptEvent[], toolUseId: string, status: LiveSessionStatus): LiveSessionStatus {
  const start = stream.findIndex((event) => event.content.some((block) => block.type === 'tool_use' && block.id === toolUseId))
  if (start < 0) return 'completed'
  let failed: boolean | null = null
  let background = false
  for (const event of stream.slice(start)) {
    if (event.kind === 'system' && event.parentToolUseId === toolUseId) {
      if (event.systemSubtype === 'task_started') background = true
      if (event.systemSubtype === 'task_notification') background = false
    }
    for (const block of event.content) if (block.type === 'tool_result' && block.tool_use_id === toolUseId) failed = !!block.is_error
    if (event.systemSubtype === 'interrupted' && (failed === null || background)) return 'inactive'
  }
  if (failed) return 'error'
  // A background agent's call returns at once, and its session waits as suspended or idle.
  if (failed === false) return background && status !== 'completed' && status !== 'error' && status !== 'inactive' ? 'running' : 'completed'
  return status === 'running' || status === 'starting' || status === 'blocked' ? 'running' : 'inactive'
}
