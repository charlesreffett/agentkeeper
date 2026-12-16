import type { Agent } from '@shared/ipc-contract'
import { t } from '@/i18n'

export function agentName(agent: Agent): string {
  if (!agent.roleName) return t(agent.isEntryPoint ? 'sessions.context.mainAgent' : 'sessions.context.agent')
  return agent.roleInstanceIndex === null ? agent.roleName : `${agent.roleName} ${agent.roleInstanceIndex}`
}
