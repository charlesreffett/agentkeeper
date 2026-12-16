import type { Agent, ContentBlock, TranscriptEvent } from '@shared/ipc-contract'

type ToolUse = Extract<ContentBlock, { type: 'tool_use' }>

export interface AgentMessage {
  /** An instance ("developer-2"), or a role ("developer") for whichever one is free. */
  to: string
  content: string
}

/** Messages to teammates in a `send_message` or `send_messages` call. Harnesses prefix the name differently. */
export function sentMessages(block: ToolUse): AgentMessage[] {
  if (!/send_messages?$/.test(block.name)) return []
  const input = (block.input ?? {}) as { messages?: unknown }
  const messages: unknown[] = Array.isArray(input.messages) ? input.messages : [input]
  return messages.filter((message): message is AgentMessage => {
    const { to, content } = (message ?? {}) as Record<string, unknown>
    return typeof to === 'string' && typeof content === 'string'
  })
}

const hasText = (event: TranscriptEvent, text: string) =>
  event.role !== 'assistant' && event.content.some((block) => block.type === 'text' && block.text.includes(text))

/** The teammate a message went to, or null while that is not known. */
export function findRecipient(message: AgentMessage, agents: Agent[], events: Record<string, TranscriptEvent[]>): Agent | null {
  const inRole = agents.filter((agent) => agent.roleId === message.to)
  if (!inRole.length) return agents.find((agent) => `${agent.roleId}-${agent.roleInstanceIndex ?? 1}` === message.to) ?? null
  if (inRole.length === 1) return inRole[0]!
  // Only the one that got it has it in its transcript.
  const received = inRole.filter((agent) => events[agent.localId]?.some((event) => hasText(event, message.content)))
  return received.length === 1 ? received[0]! : null
}
