import type { Plan } from '@shared/ipc-contract'
import { rawOf } from '@shared/runtime-identity'

/** A plan as the agents of its own runtime know it, for prompts: their tools take ids without the runtime. */
export function agentPlan(plan: Plan): Plan {
  return { ...plan, id: rawOf(plan.id), sessionIds: plan.sessionIds.map(rawOf) }
}
