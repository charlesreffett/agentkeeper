import type { Migration } from './Migration'
import agentTranscriptHistory from './009_agent_transcript_history'
import sessionContext from './010_session_context'
import sessionResponseLanguage from './011_session_response_language'
import approvals from './012_approvals'
import projectActions from './013_project_actions'
import taskCleanup from './014_task_cleanup'
import turnSnapshots from './015_turn_snapshots'
import remoteAccess from './016_remote_access'
import workflows from './017_workflows'
import sessionParent from './018_session_parent'
import assignmentDelivery from './019_assignment_delivery'
import runtimeEventLog from './020_runtime_event_log'
import remoteDevices from './021_remote_devices'
import workflowAutomation from './022_workflow_automation'
import binarySessionImages from './023_binary_session_images'

// Only migrations newer than the current epoch checkpoint live here; fresh
// databases use the snapshot instead. Add entries with
// `pnpm db:new-migration` so the revision constant, lockfile, and fixtures
// stay in step (docs/database-migrations.md).
export const coreMigrations: readonly Migration[] = [
  agentTranscriptHistory,
  sessionContext,
  sessionResponseLanguage,
  approvals,
  projectActions,
  taskCleanup,
  turnSnapshots,
  remoteAccess,
  workflows,
  sessionParent,
  assignmentDelivery,
  runtimeEventLog,
  remoteDevices,
  workflowAutomation,
  binarySessionImages,
]
