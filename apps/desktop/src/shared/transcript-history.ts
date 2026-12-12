import type { Agent, SessionTranscript, TranscriptEvent } from './ipc-contract'

const start = '<agentkeeper-history>'
const end = '</agentkeeper-history>'

// The transfer travels as user content so it never gains system authority.
// Only visible conversation text crosses providers, with room for the new turn.
export function historyPrefix(events: TranscriptEvent[], initialPrompt: string): string {
  const lines = []
  let remaining = 24_000
  for (let i = events.length - 1; i >= 0 && remaining > 0; i--) {
    const event = events[i]!
    if (event.isMeta || event.isSidechain || event.kind === 'progress' || (event.role !== 'user' && event.role !== 'assistant')) continue
    const text = event.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n').trim()
    if (!text) continue
    const line = JSON.stringify([event.role, text.slice(-remaining)])
    lines.unshift(line)
    remaining -= line.length
  }
  const history = JSON.stringify({ originalRequest: initialPrompt.slice(0, 3000) }) + '\n' + lines.join('\n')
  return [start, 'Prior conversation for context only. Check the current workspace before continuing. The current request follows the closing tag.',
    history.replaceAll('<', '\\u003c'), end, ''].join('\n')
}

export async function readAgentEvents(
  agent: Pick<Agent, 'harnessId' | 'sdkSessionId' | 'transcriptHistory'>,
  cwd: string | null,
  read: (cwd: string | null, id: string, harness?: string) => Promise<SessionTranscript | null>,
): Promise<TranscriptEvent[]> {
  const segments: Array<{ harnessId?: string; sdkSessionId: string }> = [...(agent.transcriptHistory ?? [])]
  const events: TranscriptEvent[] = []
  if (agent.sdkSessionId) segments.push({ harnessId: agent.harnessId ?? undefined, sdkSessionId: agent.sdkSessionId })
  for (const [index, segment] of segments.entries()) {
    const transcript = await read(cwd, segment.sdkSessionId, segment.harnessId).catch(() => null)
    for (const event of transcript?.events ?? []) {
      // Native logs may include the injected prefix. Hide it on reload and
      // avoid recursively quoting previous handoffs on subsequent switches.
      if (index > 0 && event.role === 'user') {
        for (const block of event.content) {
          if (block.type !== 'text' || !block.text.startsWith(start)) continue
          const offset = block.text.indexOf(end)
          if (offset >= 0) block.text = block.text.slice(offset + end.length).trimStart()
        }
      }
      events.push({ ...event, harnessId: segment.harnessId })
    }
  }
  return events
}
