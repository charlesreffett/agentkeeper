import type {
  ComposerPredictionMessage,
  ComposerPredictionRequest,
  TranscriptEvent,
} from '@shared/ipc-contract'

const CHOICE_TOOL_NAMES = new Set(['askuserquestion', 'request_user_input'])
const MAX_EVENTS = 24
const MAX_BLOCK_CHARS = 4_000

function eventText(event: TranscriptEvent): string {
  const parts: string[] = []
  for (const block of event.content) {
    if (block.type === 'text' && block.text.trim()) {
      parts.push(block.text.trim().slice(0, MAX_BLOCK_CHARS))
    } else if (block.type === 'tool_use' && CHOICE_TOOL_NAMES.has(block.name.toLowerCase())) {
      const input = JSON.stringify(block.input)
      parts.push(`[Choice requested: ${input.slice(0, MAX_BLOCK_CHARS)}]`)
    }
  }
  return parts.join('\n')
}

export function buildComposerPredictionRequest(
  agentLocalId: string,
  events: TranscriptEvent[],
): ComposerPredictionRequest | null {
  const relevant = events
    .filter((event) => !event.isMeta && !event.isSidechain && (event.role === 'user' || event.role === 'assistant'))
    .slice(-MAX_EVENTS)
    .map((event) => ({ event, content: eventText(event) }))
    .filter(({ content }) => content.length > 0)

  const latest = relevant.at(-1)
  if (!latest || latest.event.role !== 'assistant') return null

  const messages: ComposerPredictionMessage[] = relevant.map(({ event, content }) => ({
    role: event.role as 'user' | 'assistant',
    content,
  }))
  return { agentLocalId, sourceEventId: latest.event.uuid, messages }
}
