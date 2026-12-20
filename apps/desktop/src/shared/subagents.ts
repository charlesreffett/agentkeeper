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

export function isNativeSubagentCall(block: ContentBlock): block is Extract<ContentBlock, { type: 'tool_use' }> {
  return block.type === 'tool_use' && (block.name === 'Agent' || block.name === 'Task' || block.name === 'spawn_agent')
}

/** Codex exposes coordination snapshots rather than the child's full transcript. */
export function codexSubagentEvents(stream: TranscriptEvent[], toolUseId: string): TranscriptEvent[] {
  const spawn = stream.flatMap(event => event.content).find(block => block.type === 'tool_use' && block.id === toolUseId)
  if (spawn?.type !== 'tool_use') return []
  const input = spawn.input as { receiver_thread_ids?: string[] } | undefined
  const ids = input?.receiver_thread_ids ?? []
  return stream.filter(event => event.content.some(block => {
    if (block.type === 'tool_use' && block.id === toolUseId) return true
    const payload = block.type === 'tool_use' ? block.input : block.type === 'tool_result' ? block.content : null
    if (!payload || typeof payload !== 'object') return false
    const snapshot = payload as { receiver_thread_ids?: string[]; agents_states?: Record<string, unknown> }
    return ids.some(id => snapshot.receiver_thread_ids?.includes(id) || snapshot.agents_states?.[id])
  }))
}

export function codexSubagentStatus(stream: TranscriptEvent[], toolUseId: string, owner: LiveSessionStatus): LiveSessionStatus {
  const snapshots = codexSubagentEvents(stream, toolUseId)
  const spawn = snapshots.flatMap(event => event.content).find(block => block.type === 'tool_use' && block.id === toolUseId)
  const ids = spawn?.type === 'tool_use' ? (spawn.input as { receiver_thread_ids?: string[] })?.receiver_thread_ids ?? [] : []
  const states = new Map<string, string>()
  for (const event of snapshots) for (const block of event.content) {
    const payload = block.type === 'tool_use' ? block.input : block.type === 'tool_result' ? block.content : null
    if (!payload || typeof payload !== 'object') continue
    const snapshot = payload as { agents_states?: Record<string, { status: string }> }
    for (const id of ids) if (snapshot.agents_states?.[id]) states.set(id, snapshot.agents_states[id]!.status)
  }
  if ([...states.values()].some(status => status === 'errored')) return 'error'
  if (ids.length && ids.every(id => ['completed', 'shutdown'].includes(states.get(id) ?? ''))) return 'completed'
  if ([...states.values()].some(status => status === 'interrupted' || status === 'not_found')) return 'inactive'
  return owner === 'running' || owner === 'starting' || owner === 'blocked' ? 'running' : 'inactive'
}
