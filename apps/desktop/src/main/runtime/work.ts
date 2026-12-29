import type { RuntimeWork } from '@agentkeeper/runtime'
import { hasActiveTurn, workingSessionCount } from '../agent'
import { activeOperations } from '../environments'
import { hasRunningTask, liveRunCount } from '../project-actions'
import { terminalCount } from '../terminal'
import { workflowEngine } from '../workflows/runtime'

/** What a restart of this runtime would interrupt. */
export function runtimeWork(): RuntimeWork {
  return {
    sessions: workingSessionCount(),
    tasks: liveRunCount() + workflowEngine.activeCount + activeOperations() + terminalCount(),
  }
}

/**
 * Whether something runs that sleep would stall and that ends by itself.
 * Unlike runtimeWork(), it leaves out waiting for a person, open terminals,
 * and servers, any of which could keep a laptop awake for days.
 */
export function isWorking(): boolean {
  return hasActiveTurn() || hasRunningTask() || workflowEngine.isWorking() || activeOperations() > 0
}
