import { blob, index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const sessions = sqliteTable('sessions', {
  localId: text('local_id').primaryKey(),
  parentSessionId: text('parent_session_id'),
  /** null = no-project (general) session. */
  projectPath: text('project_path'),
  worktreePath: text('worktree_path'),
  branch: text('branch'),
  model: text('model'),
  effort: text('effort'),
  permissionMode: text('permission_mode'),
  harnessId: text('harness_id').notNull().default('claude-code'),
  initialPrompt: text('initial_prompt').notNull().default(''),
  agencyName: text('agency_name'),
  agencyId: text('agency_id'),
  agencyScope: text('agency_scope'),
  title: text('title'),
  workItemSourceId: text('work_item_source_id'),
  workItemId: text('work_item_id'),
  workItemExternalRef: text('work_item_external_ref'),
  workItemTitle: text('work_item_title'),
  planState: text('plan_state'),
  status: text('status').notNull().default('idle'),
  startedAt: integer('started_at').notNull(),
  lastActivityAt: integer('last_activity_at').notNull(),
  lastUserMessageAt: integer('last_user_message_at'),
  /** null = created before session languages existed; no instruction. */
  responseLanguage: text('response_language'),
})

export const sessionAssignments = sqliteTable('session_assignments', {
  id: text('id').primaryKey(),
  parentSessionId: text('parent_session_id').notNull().references(() => sessions.localId, { onDelete: 'cascade' }),
  workerSessionId: text('worker_session_id').notNull(),
  status: text('status').$type<'queued' | 'running' | 'completed' | 'blocked' | 'failed' | 'interrupted' | 'not_started'>().notNull(),
  result: text('result'),
  delivery: text('delivery').$type<'pending' | 'collected' | 'dispatched' | 'suppressed'>().notNull().default('pending'),
  createdAt: integer('created_at').notNull(),
}, (table) => [index('session_assignments_parent_idx').on(table.parentSessionId)])

export const agents = sqliteTable('agents', {
  localId: text('local_id').primaryKey(),
  sessionLocalId: text('session_local_id').notNull().references(() => sessions.localId, { onDelete: 'cascade' }),
  sdkSessionId: text('sdk_session_id'),
  handoff: text('handoff', { mode: 'json' }).$type<import('../../shared/ipc-contract').RoleHandoff>(),
  transcriptHistory: text('transcript_history', { mode: 'json' }).$type<Array<{ harnessId: string; sdkSessionId: string }>>(),
  /** null = inherit the session's harness/model. */
  harnessId: text('harness_id'),
  model: text('model'),
  roleId: text('role_id'),
  roleName: text('role_name'),
  roleInstanceIndex: integer('role_instance_index'),
  initialPrompt: text('initial_prompt').notNull().default(''),
  isEntryPoint: integer('is_entry_point').notNull().default(0),
  status: text('status').notNull().default('idle'),
  startedAt: integer('started_at').notNull(),
  lastActivityAt: integer('last_activity_at').notNull(),
})

export const sessionContext = sqliteTable('session_context', {
  agentId: text('agent_id').primaryKey().references(() => agents.localId, { onDelete: 'cascade' }),
  notes: text('notes'),
  checkpoint: text('checkpoint'),
  pending: text('pending'),
  recovery: text('recovery'),
})

export const sessionImages = sqliteTable('session_images', {
  agentId: text('agent_id').notNull().references(() => agents.localId, { onDelete: 'cascade' }),
  digest: text('digest').notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  data: text('data').notNull(),
  bytes: blob('bytes', { mode: 'buffer' }),
  source: text('source').notNull(),
}, t => [primaryKey({ columns: [t.agentId, t.digest] })])

export const agencyHandoffs = sqliteTable('agency_handoffs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  agencyInstanceId: text('agency_instance_id').notNull(),
  roleId: text('role_id').notNull(),
  instanceIndex: integer('instance_index').notNull(),
  summary: text('summary').notNull(),
  createdAt: integer('created_at').notNull(),
})

export const costEntries = sqliteTable('cost_entries', {
  key: text('key').primaryKey(),
  date: text('date').notNull(),
  model: text('model').notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
  cacheCreationTokens: integer('cache_creation_tokens').notNull().default(0),
  inputCostUsd: real('input_cost_usd').notNull().default(0),
  outputCostUsd: real('output_cost_usd').notNull().default(0),
  cacheReadCostUsd: real('cache_read_cost_usd').notNull().default(0),
  cacheCreationCostUsd: real('cache_creation_cost_usd').notNull().default(0),
  costUsd: real('cost_usd').notNull().default(0),
  recordedAt: text('recorded_at').notNull(),
})

export const projects = sqliteTable('projects', {
  path: text('path').primaryKey(),
  name: text('name').notNull(),
  remotes: text('remotes').notNull().default('[]'),
  lastOpenedAt: integer('last_opened_at').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
})

export const appState = sqliteTable('app_state', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
})

export const sessionStats = sqliteTable('session_stats', {
  sessionLocalId: text('session_local_id').primaryKey(),
  agentLocalId: text('agent_local_id'),
  totalTokens: integer('total_tokens').notNull().default(0),
  totalCostUsd: real('total_cost_usd').notNull().default(0),
  turnCount: integer('turn_count').notNull().default(0),
  inProgressTokens: integer('in_progress_tokens').notNull().default(0),
  updatedAt: integer('updated_at').notNull(),
})

export const modelPricing = sqliteTable('model_pricing', {
  modelId: text('model_id').primaryKey(),
  inputPerM: real('input_per_m').notNull(),
  outputPerM: real('output_per_m').notNull(),
  cacheWrite5mPerM: real('cache_write_5m_per_m').notNull(),
  cacheWrite1hPerM: real('cache_write_1h_per_m').notNull(),
  cacheReadPerM: real('cache_read_per_m').notNull(),
  source: text('source').notNull().default('bundled'),
  updatedAt: integer('updated_at').notNull(),
})

export const drafts = sqliteTable('drafts', {
  sessionLocalId: text('session_local_id').primaryKey(),
  text: text('text').notNull().default(''),
  attachments: text('attachments').notNull().default('[]'),
  updatedAt: integer('updated_at').notNull(),
})

export const queuedMessages = sqliteTable('queued_messages', {
  id: text('id').primaryKey(),
  agentLocalId: text('agent_local_id').notNull(),
  sessionLocalId: text('session_local_id').notNull().references(() => sessions.localId, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  attachments: text('attachments').notNull().default('[]'),
  position: integer('position').notNull(),
  createdAt: integer('created_at').notNull(),
  /** Set when a device limited to less than full access queued it. */
  maxAccess: text('max_access').$type<import('../../shared/ipc-contract').AccessLevel>(),
})

export const approvals = sqliteTable('approvals', {
  id: text('id').primaryKey(),
  agentId: text('agent_id').notNull().references(() => agents.localId, { onDelete: 'cascade' }),
  sessionId: text('session_id').notNull(),
  requestKey: text('request_key').notNull(),
  request: text('request').notNull(),
  status: text('status').notNull(),
  decidedBy: text('decided_by'),
  decision: text('decision'),
  createdAt: integer('created_at').notNull(),
  decidedAt: integer('decided_at'),
})

export const projectTrust = sqliteTable('project_trust', {
  projectPath: text('project_path').notNull(),
  configHash: text('config_hash').notNull(),
  trustedAt: integer('trusted_at').notNull(),
}, (t) => [primaryKey({ columns: [t.projectPath, t.configHash] })])

export const actionRuns = sqliteTable('action_runs', {
  id: text('id').primaryKey(),
  projectPath: text('project_path').notNull(),
  worktreePath: text('worktree_path').notNull(),
  actionId: text('action_id').notNull(),
  trigger: text('trigger').notNull(),
  agentLocalId: text('agent_local_id'),
  status: text('status').notNull(),
  startedAt: integer('started_at').notNull(),
  endedAt: integer('ended_at'),
  exitCode: integer('exit_code'),
  url: text('url'),
  outputTail: text('output_tail').notNull().default(''),
})

export const worktreePorts = sqliteTable('worktree_ports', {
  worktreePath: text('worktree_path').primaryKey(),
  portOffset: integer('port_offset').notNull().unique(),
})

export const worktrees = sqliteTable('worktrees', {
  path: text('path').primaryKey(),
  projectPath: text('project_path').notNull(),
  branch: text('branch'),
  baseRef: text('base_ref'),
  head: text('head'),
  createdBySession: text('created_by_session'),
  createdAt: integer('created_at').notNull(),
  owned: integer('owned').notNull().default(1),
  status: text('status').notNull().default('active'),
  archivedTag: text('archived_tag'),
  removedAt: integer('removed_at'),
})

export const cleanupRuns = sqliteTable('cleanup_runs', {
  id: text('id').primaryKey(),
  scopeKind: text('scope_kind').notNull(),
  scopeId: text('scope_id').notNull(),
  projectPath: text('project_path'),
  status: text('status').notNull(),
  plan: text('plan').notNull(),
  options: text('options').notNull().default('{}'),
  journal: text('journal').notNull().default('[]'),
  report: text('report'),
  startedAt: integer('started_at').notNull(),
  endedAt: integer('ended_at'),
})

export const plans = sqliteTable('plans', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull().references(() => projects.path, { onDelete: 'cascade' }),
  sessionId: text('session_id').references(() => sessions.localId, { onDelete: 'set null' }),
  workItemId: text('work_item_id'),
  workItemSourceId: text('work_item_source_id'),
  workItemExternalRef: text('work_item_external_ref'),
  workItemTitle: text('work_item_title'),
  planRef: text('plan_ref'),
  title: text('title').notNull(),
  prompt: text('prompt'),
  status: text('status').notNull().default('planned'),
  planningModel: text('planning_model'),
  estimatedMinutes: integer('estimated_minutes').notNull().default(0),
  agencyId: text('agency_id'),
  agencyScope: text('agency_scope'),
  createdAt: integer('created_at').notNull(),
  startedAt: integer('started_at'),
  updatedAt: integer('updated_at').notNull(),
  completedAt: integer('completed_at'),
  brief: text('brief'),
})

export const planSessions = sqliteTable('plan_sessions', {
  planId: text('plan_id').notNull().references(() => plans.id, { onDelete: 'cascade' }),
  sessionLocalId: text('session_local_id').notNull().references(() => sessions.localId, { onDelete: 'cascade' }),
  stepId: text('step_id'),
  addedAt: integer('added_at').notNull(),
}, (table) => ({
  pk: primaryKey({ columns: [table.planId, table.sessionLocalId] }),
}))

export const progressReports = sqliteTable('progress_reports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  planId: text('plan_id').references(() => plans.id, { onDelete: 'set null' }),
  sessionLocalId: text('session_local_id').notNull().references(() => sessions.localId, { onDelete: 'cascade' }),
  agentLocalId: text('agent_local_id').notNull(),
  stepId: text('step_id'),
  state: text('state').notNull(),
  note: text('note').notNull(),
  createdAt: integer('created_at').notNull(),
})

export const pushReviews = sqliteTable('push_reviews', {
  id: text('id').primaryKey(),
  sessionLocalId: text('session_local_id').notNull().references(() => sessions.localId, { onDelete: 'cascade' }),
  agentLocalId: text('agent_local_id').notNull(),
  planId: text('plan_id').references(() => plans.id, { onDelete: 'set null' }),
  branch: text('branch'),
  baseSha: text('base_sha').notNull(),
  headSha: text('head_sha').notNull(),
  verdict: text('verdict').notNull(),
  summary: text('summary').notNull(),
  findings: text('findings').notNull().default('[]'),
  createdAt: integer('created_at').notNull(),
})

export const pluginStorage = sqliteTable('plugin_storage', {
  pluginId: text('plugin_id').notNull(),
  key: text('key').notNull(),
  value: text('value').notNull(),
}, (table) => ({
  pk: primaryKey({ columns: [table.pluginId, table.key] }),
}))

export const pluginRegistry = sqliteTable('plugin_registry', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  version: text('version').notNull(),
  enabled: integer('enabled').notNull().default(1),
  manifest: text('manifest').notNull(),
  source: text('source').notNull(),
  installedAt: integer('installed_at').notNull(),
  devPath: text('dev_path'),
  grantedAuthority: text('granted_authority').notNull().default('{"permissions":[],"networkHosts":[],"environmentVariables":[]}'),
  actionRequired: integer('action_required').notNull().default(0),
})

export const planSteps = sqliteTable('plan_steps', {
  id: text('id').primaryKey(),
  planId: text('plan_id').notNull().references(() => plans.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  title: text('title').notNull(),
  summary: text('summary'),
  instructions: text('instructions'),
  filesInScope: text('files_in_scope').notNull().default('[]'),
  model: text('model').notNull(),
  agent: text('agent').notNull(),
  estimatedMinutes: integer('estimated_minutes').notNull().default(0),
  actualMinutes: integer('actual_minutes'),
  status: text('status').notNull().default('pending'),
  parallel: integer('parallel').notNull().default(0),
  requiresApproval: integer('requires_approval').notNull().default(0),
  context: text('context'),
  startedAt: integer('started_at'),
  completedAt: integer('completed_at'),
  failedAt: integer('failed_at'),
})

export const turnSnapshots = sqliteTable('turn_snapshots', {
  agentLocalId: text('agent_local_id').notNull().references(() => agents.localId, { onDelete: 'cascade' }),
  turn: integer('turn').notNull(),
  worktreePath: text('worktree_path').notNull(),
  startRef: text('start_ref'),
  endRef: text('end_ref'),
  startedAt: integer('started_at').notNull(),
  endedAt: integer('ended_at'),
  otherWritersDetected: integer('other_writers_detected', { mode: 'boolean' }).notNull().default(false),
  skipReason: text('skip_reason'),
}, t => [primaryKey({ columns: [t.agentLocalId, t.turn] })])

export const reviewNotes = sqliteTable('review_notes', {
  id: text('id').primaryKey(),
  sessionLocalId: text('session_local_id').notNull().references(() => sessions.localId, { onDelete: 'cascade' }),
  agentLocalId: text('agent_local_id'),
  worktreePath: text('worktree_path').notNull(),
  source: text('source', { mode: 'json' }).$type<import('../../shared/diffs').DiffSource>().notNull(),
  file: text('file').notNull(),
  startLine: integer('start_line').notNull(),
  endLine: integer('end_line').notNull(),
  side: text('side').$type<'old' | 'new'>().notNull(),
  snippet: text('snippet').notNull(),
  body: text('body').notNull(),
  status: text('status').$type<'draft' | 'sent' | 'addressed' | 'reopened' | 'resolved' | 'archived'>().notNull().default('draft'),
  createdAt: integer('created_at').notNull(),
  sentAt: integer('sent_at'),
})

export const remoteTokens = sqliteTable('remote_tokens', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  client: text('client').$type<import('../../shared/ipc-contract').RemoteClient>().notNull(),
  scopes: text('scopes', { mode: 'json' }).$type<import('../../shared/ipc-contract').RemoteScope[]>().notNull(),
  /** SHA-256 of the secret; the secret itself is never stored. */
  secretHash: text('secret_hash').notNull().unique(),
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at'),
  expiresAt: integer('expires_at'),
  revokedAt: integer('revoked_at'),
})

export const remoteAudit = sqliteTable('remote_audit', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  tokenId: text('token_id'),
  client: text('client').$type<import('../../shared/ipc-contract').RemoteClient>().notNull(),
  action: text('action').notNull(),
  result: text('result').$type<import('../../shared/ipc-contract').RemoteAuditResult>().notNull(),
  address: text('address'),
  createdAt: integer('created_at').notNull(),
  deviceId: text('device_id'),
})

export const remoteDevices = sqliteTable('remote_devices', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** P-256 public key, base64url of its SPKI encoding. */
  publicKey: text('public_key').notNull().unique(),
  scopes: text('scopes', { mode: 'json' }).$type<import('../../shared/ipc-contract').DeviceScope[]>().notNull(),
  maxAccess: text('max_access').$type<import('../../shared/ipc-contract').AccessLevel>().notNull(),
  /** `desktop`, `cli`, or the id of the device whose code was used. */
  pairedBy: text('paired_by').notNull(),
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at'),
  revokedAt: integer('revoked_at'),
})

export const runtimeEvents = sqliteTable('runtime_events', {
  seq: integer('seq').primaryKey().notNull(),
  at: integer('at').notNull(),
  topic: text('topic').notNull(),
  payload: text('payload').notNull(),
})

export const runtimeEventLogState = sqliteTable('runtime_event_log_state', {
  singleton: integer('singleton').primaryKey().notNull(),
  lastSeq: integer('last_seq').notNull(),
  prunedThrough: integer('pruned_through').notNull(),
})

export const workflowAutomation = sqliteTable('workflow_automation', {
  projectPath: text('project_path').notNull().references(() => projects.path, { onDelete: 'cascade' }),
  workflowId: text('workflow_id').notNull(),
  state: text('state').notNull(),
}, (table) => [primaryKey({ columns: [table.projectPath, table.workflowId] })])

export const workflowRuns = sqliteTable('workflow_runs', {
  id: text('id').primaryKey().notNull(),
  projectPath: text('project_path').notNull(),
  projectIdentity: text('project_identity').notNull(),
  workflowId: text('workflow_id').notNull(),
  definitionHash: text('definition_hash').notNull(),
  definition: text('definition').notNull(),
  trigger: text('trigger').notNull(),
  inputs: text('inputs').notNull(),
  status: text('status', { enum: ['queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled', 'skipped'] }).notNull(),
  planId: text('plan_id').references(() => plans.id, { onDelete: 'set null' }),
  startedAt: integer('started_at'),
  endedAt: integer('ended_at'),
  ownerPid: integer('owner_pid'),
  ownerStartedAt: text('owner_started_at'),
  ownerToken: text('owner_token'),
})

export const workflowSteps = sqliteTable('workflow_steps', {
  runId: text('run_id').notNull().references(() => workflowRuns.id, { onDelete: 'cascade' }),
  stepId: text('step_id').notNull(),
  attempt: integer('attempt').notNull(),
  superseded: integer('superseded', { mode: 'boolean' }).notNull().default(false),
  status: text('status', { enum: ['running', 'waiting', 'succeeded', 'skipped', 'failed', 'cancelled'] }).notNull(),
  output: text('output'),
  error: text('error'),
  startedAt: integer('started_at').notNull(),
  endedAt: integer('ended_at'),
}, (table) => [primaryKey({ columns: [table.runId, table.stepId, table.attempt] })])
