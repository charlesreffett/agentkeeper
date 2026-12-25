import { workingSessions } from '../agent'
import { hasRunningTask } from '../project-actions'
import { terminalOwners } from '../session-terminal'
import { workflowEngine } from '../workflows/runtime'
import { msSinceUse } from './last-use'

export interface RuntimeActivity {
  /** Sessions that are working, waiting for an answer, or due to continue by themselves. */
  activeSessions: number
  /** Time since anything was in use; 0 while something still is. */
  idleForMs: number
}

/**
 * Answered by the runtime inside an environment. Read from the live agents,
 * because the status in the database can lag when no window is connected.
 * Connected clients do not matter here: only what they do.
 */
export function runtimeActivity(): RuntimeActivity {
  const sessions = workingSessions()
  // A harness in a terminal can wait for an approval without printing anything.
  for (const { sessionId } of terminalOwners()) sessions.add(sessionId)
  const busy = sessions.size > 0 || hasRunningTask() || workflowEngine.isRunning()
  return { activeSessions: sessions.size, idleForMs: busy ? 0 : msSinceUse() }
}
