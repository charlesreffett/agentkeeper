import baseline from './001_current_schema'
import pluginWorkItemBoundary from './002_plugin_work_item_boundary'
import pluginPermissionGrants from './003_plugin_permission_grants'
import providerNeutralProjectRemotes from './004_provider_neutral_project_remotes'
import planOrchestration from './005_plan_orchestration'
import usage from './006_usage'
import queuedMessages from './007_queued_messages'
import agentHarness from './008_agent_harness'
import type { Migration } from './Migration'

export const coreMigrations: readonly Migration[] = [
  baseline,
  pluginWorkItemBoundary,
  pluginPermissionGrants,
  providerNeutralProjectRemotes,
  planOrchestration,
  usage,
  queuedMessages,
  agentHarness,
]
