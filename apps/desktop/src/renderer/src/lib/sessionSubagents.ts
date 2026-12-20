import { claudeSubagentLink, type AgentLink } from '@/composables/useAgentLinks'
import type { LiveSession } from '@/stores/sessions'
import type { Approval, LiveSessionStatus } from '@shared/ipc-contract'
import { codexSubagentStatus, isSubagentEvent, subagentStatus } from '@shared/subagents'

export interface SessionSubagent extends AgentLink {
  id: string
  status: LiveSessionStatus
}

export function sessionSubagents(session: LiveSession, pending: Approval[]): SessionSubagent[] {
  const workers = new Map<string, SessionSubagent>()
  for (const owner of session.agents) {
    const stream = session.agentEvents[owner.localId] ?? []
    for (const event of stream) {
      if (isSubagentEvent(event)) continue
      for (const block of event.content) {
        if (block.type !== 'tool_use' || workers.has(block.id)) continue
        const link = claudeSubagentLink(block, event.harnessId ?? owner.harnessId ?? session.harnessId, owner.localId)
        if (!link) continue
        const blocked = pending.some((approval) =>
          approval.agentLocalId === owner.localId && approval.request.subagent?.id === block.id)
        workers.set(block.id, {
          id: block.id,
          ...link,
          status: blocked ? 'blocked' : (event.harnessId ?? owner.harnessId ?? session.harnessId) === 'codex' ? codexSubagentStatus(stream, block.id, owner.status) : subagentStatus(stream, block.id, owner.status),
        })
      }
    }
  }
  return [...workers.values()].reverse()
}
