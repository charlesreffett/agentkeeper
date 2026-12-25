import type { RuntimeWork } from '@agentkeeper/runtime'
import { workingSessionCount } from '../agent'
import { activeOperations } from '../environments'
import { liveRunCount } from '../project-actions'
import { terminalCount } from '../terminal'
import { workflowEngine } from '../workflows/runtime'

/** What a restart of this runtime would interrupt. */
export function runtimeWork(): RuntimeWork {
  return {
    sessions: workingSessionCount(),
    tasks: liveRunCount() + workflowEngine.activeCount + activeOperations() + terminalCount(),
  }
}
