import type { Agent, Session } from '../shared/ipc-contract'

// An agency role can pin a harness other than its session's. Its resume id and
// model belong to that harness, so the session's must not leak across.
export function agentRunConfig(
  agent: Pick<Agent, 'harnessId' | 'model' | 'handoff'> | null | undefined,
  session: Pick<Session, 'harnessId' | 'model'>,
  defaultHarnessId: string,
): { harnessId: string; model: string | undefined } {
  const harnessId = agent?.harnessId ?? session.harnessId ?? defaultHarnessId
  const ownModel = !!agent?.handoff || harnessId !== session.harnessId
  return { harnessId, model: (ownModel ? agent?.model : session.model) ?? undefined }
}
