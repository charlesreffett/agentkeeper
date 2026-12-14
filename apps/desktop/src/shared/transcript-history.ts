import type { Agent, ContentBlock, SessionTranscript, TranscriptEvent } from './ipc-contract'
import { stripSessionNote } from './session-language'

const start = '<agentkeeper-history>'
const end = '</agentkeeper-history>'
const guidance = 'Prior conversation for context only. Check the current workspace before continuing. The current request follows the closing tag.'

export function visibleText(event: TranscriptEvent): string {
  if (event.isMeta || event.isSidechain || event.parentToolUseId || event.kind === 'progress' ||
      (event.role !== 'user' && event.role !== 'assistant')) return ''
  return event.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n').trim()
}

function encode(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c')
}

// Budget serialized text including escaped characters. Keep the tail of the
// oldest included turn when the full line won't fit.
export function recentHistory(events: TranscriptEvent[], remaining = 24_000): string {
  const lines = []
  for (let i = events.length - 1; i >= 0 && remaining > 24; i--) {
    const event = events[i]!
    const text = visibleText(event)
    if (!text) continue
    let length = Math.min(text.length, remaining)
    let line = encode([event.role, text.slice(-length)])
    while (line.length + 1 > remaining && length > 0) {
      length = Math.floor(length * (remaining - 1) / line.length)
      line = encode([event.role, text.slice(-length)])
    }
    if (!length) break
    lines.unshift(line)
    remaining -= line.length + 1
    if (length < text.length) break
  }
  return lines.join('\n')
}

export function composeHistory(objective: string, recent: string, notes = ''): string {
  return [start, guidance, encode({ originalRequest: objective.slice(0, 3000), notes: notes || undefined }),
    recent, end, ''].join('\n')
}

export function historyPrefix(events: TranscriptEvent[], initialPrompt: string): string {
  return composeHistory(initialPrompt, recentHistory(events), '')
}

export async function readAgentEvents(
  agent: Pick<Agent, 'harnessId' | 'sdkSessionId' | 'transcriptHistory'>,
  cwd: string | null,
  read: (cwd: string | null, id: string, harness?: string) => Promise<SessionTranscript | null>,
  missing?: () => void,
): Promise<TranscriptEvent[]> {
  const segments: Array<{ harnessId?: string; sdkSessionId: string }> = [...(agent.transcriptHistory ?? [])]
  const events: TranscriptEvent[] = []
  if (agent.sdkSessionId) segments.push({ harnessId: agent.harnessId ?? undefined, sdkSessionId: agent.sdkSessionId })
  for (const segment of segments) {
    const transcript = await read(cwd, segment.sdkSessionId, segment.harnessId).catch(() => null)
    if (!transcript) missing?.()
    let firstUser = true
    for (const event of transcript?.events ?? []) {
      let content = event.content
      if (agent.transcriptHistory && firstUser && event.role === 'user' && !event.isMeta) {
        firstUser = false
        content = content.map(block => {
          if (block.type !== 'text' || !block.text.startsWith(start + '\n' + guidance)) return block
          const offset = block.text.indexOf(end)
          return offset < 0 ? block : { ...block, text: block.text.slice(offset + end.length).trimStart() }
        })
      }
      if (event.role === 'user') {
        content = content.flatMap((block): ContentBlock[] => {
          if (block.type !== 'text') return [block]
          const text = stripSessionNote(block.text)
          return text === block.text ? [block] : text ? [{ ...block, text }] : []
        })
      }
      events.push({ ...event, content, harnessId: segment.harnessId })
    }
  }
  return events
}
