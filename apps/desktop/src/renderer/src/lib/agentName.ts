import type { Agent } from '@shared/ipc-contract'
import type { AgentTarget } from '@/lib/sessionRail'
import { t } from '@/i18n'

export function agentName(agent: Agent): string {
  if (!agent.roleName) return t(agent.isEntryPoint ? 'sessions.context.mainAgent' : 'sessions.context.agent')
  return agent.roleInstanceIndex === null ? agent.roleName : `${agent.roleName} ${agent.roleInstanceIndex}`
}

export function agentTabName(tab: AgentTarget, agents: Agent[]): string {
  const agent = agents.find((agent) => agent.localId === tab.agentLocalId)
  return tab.subagent?.name ?? (agent ? agentName(agent) : t('sessions.context.agent'))
}
