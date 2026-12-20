import { inject, provide, type InjectionKey } from 'vue'
import type { ContentBlock } from '@shared/ipc-contract'
import { isNativeSubagentCall } from '@shared/subagents'
import type { ActivityItem } from '@shared/transcript-grouping'
import { findRecipient, sentMessages } from '@/lib/agentMessages'
import { agentName, agentTabName } from '@/lib/agentName'
import type { AgentTarget } from '@/lib/sessionRail'
import { useSessionStore } from '@/stores/sessions'
import { t } from '@/i18n'

export interface AgentLink {
  name: string
  target: AgentTarget
}

const OWNER: InjectionKey<() => string> = Symbol('agent link owner')

/** Lets the transcript below link to the agents that `owner` handed work to. */
export function provideAgentLinks(owner: () => string): void {
  provide(OWNER, owner)
}

export function claudeSubagentLink(block: ContentBlock, harness: string | null | undefined, agentLocalId: string): AgentLink | null {
  if (!isNativeSubagentCall(block) || (harness !== 'claude-code' && harness !== 'codex')) return null
  const input = (block.input ?? {}) as Record<string, unknown>
  const name = [input['description'], input['subagent_type'], input['prompt']].find((value): value is string => typeof value === 'string' && !!value)
    ?? t('sessions.context.agent')
  return { name, target: { agentLocalId, subagent: { toolUseId: block.id, name } } }
}

export function useAgentLinks() {
  const owner = inject(OWNER, null)
  const store = useSessionStore()

  function find({ block, event }: Pick<ActivityItem, 'block' | 'event'>): AgentLink[] {
    const session = store.currentSession
    if (!owner || !session || block.type !== 'tool_use') return []
    const agentLocalId = owner()
    const harness = event.harnessId ?? session.agents.find((agent) => agent.localId === agentLocalId)?.harnessId ?? session.harnessId
    const subagent = claudeSubagentLink(block, harness, agentLocalId)
    if (subagent) return [subagent]
    const recipients = sentMessages(block).flatMap((message) => findRecipient(message, session.agents, session.agentEvents) ?? [])
    return [...new Set(recipients)].map((agent) => ({ name: agentName(agent), target: { agentLocalId: agent.localId } }))
  }

  return { find }
}
