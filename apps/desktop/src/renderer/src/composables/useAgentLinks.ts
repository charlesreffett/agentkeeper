import { inject, provide, type InjectionKey } from 'vue'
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

export function useAgentLinks() {
  const owner = inject(OWNER, null)
  const store = useSessionStore()

  function find({ block, event }: ActivityItem): AgentLink[] {
    const session = store.currentSession
    if (!owner || !session || block.type !== 'tool_use') return []
    const agentLocalId = owner()
    const harness = event.harnessId ?? session.agents.find((agent) => agent.localId === agentLocalId)?.harnessId ?? session.harnessId
    // Claude called this tool Task before. Other harnesses don't report what their subagents do.
    if (harness === 'claude-code' && (block.name === 'Agent' || block.name === 'Task')) {
      const input = (block.input ?? {}) as Record<string, unknown>
      const name = [input['description'], input['subagent_type']].find((value) => typeof value === 'string' && value) as string | undefined
      const target = { agentLocalId, subagent: { toolUseId: block.id, name: name ?? t('sessions.context.agent') } }
      return [{ name: agentTabName(target, session.agents), target }]
    }
    const recipients = sentMessages(block).flatMap((message) => findRecipient(message, session.agents, session.agentEvents) ?? [])
    return [...new Set(recipients)].map((agent) => ({ name: agentName(agent), target: { agentLocalId: agent.localId } }))
  }

  return { find }
}
