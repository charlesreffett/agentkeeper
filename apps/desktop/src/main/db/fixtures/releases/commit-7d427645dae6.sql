PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE review_notes (
  id TEXT PRIMARY KEY NOT NULL,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  agent_local_id TEXT,
  worktree_path TEXT NOT NULL,
  source TEXT NOT NULL,
  file TEXT NOT NULL,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  side TEXT NOT NULL,
  snippet TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at INTEGER NOT NULL,
  sent_at INTEGER
);
INSERT INTO "review_notes" VALUES('review_notes.id.1','sessions.local_id.1','review_notes.agent_local_id.1','review_notes.worktree_path.1','review_notes.source.1','review_notes.file.1',1,1,'review_notes.side.1','review_notes.snippet.1','review_notes.body.1','review_notes.status.1',1,1);
INSERT INTO "review_notes" VALUES('review_notes.id.2','sessions.local_id.2','review_notes.agent_local_id.2','review_notes.worktree_path.2','review_notes.source.2','review_notes.file.2',2,2,'review_notes.side.2','review_notes.snippet.2','review_notes.body.2','review_notes.status.2',2,2);
CREATE TABLE turn_snapshots (
  agent_local_id TEXT NOT NULL REFERENCES agents(local_id) ON DELETE CASCADE,
  turn INTEGER NOT NULL,
  worktree_path TEXT NOT NULL,
  start_ref TEXT,
  end_ref TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  other_writers_detected INTEGER NOT NULL DEFAULT 0,
  skip_reason TEXT,
  PRIMARY KEY(agent_local_id, turn)
);
INSERT INTO "turn_snapshots" VALUES('agents.local_id.1',1,'turn_snapshots.worktree_path.1','turn_snapshots.start_ref.1','turn_snapshots.end_ref.1',1,1,1,'turn_snapshots.skip_reason.1');
INSERT INTO "turn_snapshots" VALUES('agents.local_id.2',2,'turn_snapshots.worktree_path.2','turn_snapshots.start_ref.2','turn_snapshots.end_ref.2',2,2,2,'turn_snapshots.skip_reason.2');
CREATE TABLE projects (
  path TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  last_opened_at INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  remotes TEXT NOT NULL DEFAULT '[]'
);
INSERT INTO "projects" VALUES('projects.path.1','projects.name.1',1,1,'[]');
INSERT INTO "projects" VALUES('projects.path.2','projects.name.2',2,2,'[]');
CREATE TABLE sessions (
  local_id TEXT PRIMARY KEY NOT NULL,
  project_path TEXT,
  worktree_path TEXT,
  branch TEXT,
  model TEXT,
  effort TEXT,
  permission_mode TEXT,
  harness_id TEXT NOT NULL DEFAULT 'claude-code',
  initial_prompt TEXT NOT NULL DEFAULT '',
  agency_name TEXT,
  agency_id TEXT,
  agency_scope TEXT,
  title TEXT,
  work_item_title TEXT,
  plan_state TEXT,
  status TEXT NOT NULL DEFAULT 'idle',
  started_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  last_user_message_at INTEGER,
  work_item_source_id TEXT,
  work_item_id TEXT,
  work_item_external_ref TEXT,
  response_language TEXT,
  parent_session_id TEXT
);
INSERT INTO "sessions" VALUES('sessions.local_id.1','sessions.project_path.1','sessions.worktree_path.1','sessions.branch.1','sessions.model.1','sessions.effort.1','sessions.permission_mode.1','sessions.harness_id.1','sessions.initial_prompt.1','sessions.agency_name.1','sessions.agency_id.1','sessions.agency_scope.1','sessions.title.1','sessions.work_item_title.1','sessions.plan_state.1','sessions.status.1',1,1,1,'sessions.work_item_source_id.1','sessions.work_item_id.1','sessions.work_item_external_ref.1','sessions.response_language.1','sessions.parent_session_id.1');
INSERT INTO "sessions" VALUES('sessions.local_id.2','sessions.project_path.2','sessions.worktree_path.2','sessions.branch.2','sessions.model.2','sessions.effort.2','sessions.permission_mode.2','sessions.harness_id.2','sessions.initial_prompt.2','sessions.agency_name.2','sessions.agency_id.2','sessions.agency_scope.2','sessions.title.2','sessions.work_item_title.2','sessions.plan_state.2','sessions.status.2',2,2,2,'sessions.work_item_source_id.2','sessions.work_item_id.2','sessions.work_item_external_ref.2','sessions.response_language.2','sessions.parent_session_id.2');
CREATE TABLE session_assignments (
  id TEXT PRIMARY KEY NOT NULL,
  parent_session_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  worker_session_id TEXT NOT NULL,
  status TEXT NOT NULL,
  result TEXT,
  created_at INTEGER NOT NULL,
  delivery TEXT NOT NULL DEFAULT 'pending'
);
INSERT INTO "session_assignments" VALUES('session_assignments.id.1','sessions.local_id.1','session_assignments.worker_session_id.1','session_assignments.status.1','session_assignments.result.1',1,'session_assignments.delivery.1');
INSERT INTO "session_assignments" VALUES('session_assignments.id.2','sessions.local_id.2','session_assignments.worker_session_id.2','session_assignments.status.2','session_assignments.result.2',2,'session_assignments.delivery.2');
CREATE TABLE agents (
  local_id TEXT PRIMARY KEY NOT NULL,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  sdk_session_id TEXT,
  role_id TEXT,
  role_name TEXT,
  role_instance_index INTEGER,
  initial_prompt TEXT NOT NULL DEFAULT '',
  is_entry_point INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'idle',
  started_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  harness_id TEXT,
  model TEXT,
  transcript_history TEXT,
  handoff TEXT
);
INSERT INTO "agents" VALUES('agents.local_id.1','sessions.local_id.1','agents.sdk_session_id.1','agents.role_id.1','agents.role_name.1',1,'agents.initial_prompt.1',1,'agents.status.1',1,1,'agents.harness_id.1','agents.model.1','agents.transcript_history.1','agents.handoff.1');
INSERT INTO "agents" VALUES('agents.local_id.2','sessions.local_id.2','agents.sdk_session_id.2','agents.role_id.2','agents.role_name.2',2,'agents.initial_prompt.2',2,'agents.status.2',2,2,'agents.harness_id.2','agents.model.2','agents.transcript_history.2','agents.handoff.2');
CREATE TABLE agency_handoffs (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  agency_instance_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  instance_index INTEGER NOT NULL,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO "agency_handoffs" VALUES(1,'agency_handoffs.agency_instance_id.1','agency_handoffs.role_id.1',1,'agency_handoffs.summary.1',1);
INSERT INTO "agency_handoffs" VALUES(2,'agency_handoffs.agency_instance_id.2','agency_handoffs.role_id.2',2,'agency_handoffs.summary.2',2);
CREATE TABLE session_context (
  agent_id TEXT PRIMARY KEY NOT NULL REFERENCES agents(local_id) ON DELETE CASCADE,
  notes TEXT,
  checkpoint TEXT,
  pending TEXT,
  recovery TEXT
);
INSERT INTO "session_context" VALUES('agents.local_id.1','session_context.notes.1','session_context.checkpoint.1','session_context.pending.1','session_context.recovery.1');
INSERT INTO "session_context" VALUES('agents.local_id.2','session_context.notes.2','session_context.checkpoint.2','session_context.pending.2','session_context.recovery.2');
CREATE TABLE session_images (
  agent_id TEXT NOT NULL REFERENCES agents(local_id) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  source TEXT NOT NULL,
  PRIMARY KEY (agent_id, digest)
);
INSERT INTO "session_images" VALUES('agents.local_id.1','session_images.digest.1','session_images.name.1','session_images.mime.1','session_images.data.1','session_images.source.1');
INSERT INTO "session_images" VALUES('agents.local_id.2','session_images.digest.2','session_images.name.2','session_images.mime.2','session_images.data.2','session_images.source.2');
CREATE TABLE app_state (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
INSERT INTO "app_state" VALUES('app_state.key.1','app_state.value.1');
INSERT INTO "app_state" VALUES('app_state.key.2','app_state.value.2');
CREATE TABLE cost_entries (
  key TEXT PRIMARY KEY NOT NULL,
  date TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  input_cost_usd REAL NOT NULL DEFAULT 0,
  output_cost_usd REAL NOT NULL DEFAULT 0,
  cache_read_cost_usd REAL NOT NULL DEFAULT 0,
  cache_creation_cost_usd REAL NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  recorded_at TEXT NOT NULL
);
INSERT INTO "cost_entries" VALUES('cost_entries.key.1','cost_entries.date.1','cost_entries.model.1',1,1,1,1,1.25,1.25,1.25,1.25,1.25,'cost_entries.recorded_at.1');
INSERT INTO "cost_entries" VALUES('cost_entries.key.2','cost_entries.date.2','cost_entries.model.2',2,2,2,2,2.25,2.25,2.25,2.25,2.25,'cost_entries.recorded_at.2');
CREATE TABLE drafts (
  session_local_id TEXT PRIMARY KEY NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  attachments TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);
INSERT INTO "drafts" VALUES('drafts.session_local_id.1','drafts.text.1','[]',1);
INSERT INTO "drafts" VALUES('drafts.session_local_id.2','drafts.text.2','[]',2);
CREATE TABLE session_stats (
  session_local_id TEXT PRIMARY KEY NOT NULL,
  agent_local_id TEXT,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  turn_count INTEGER NOT NULL DEFAULT 0,
  in_progress_tokens INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
INSERT INTO "session_stats" VALUES('session_stats.session_local_id.1','session_stats.agent_local_id.1',1,1.25,1,1,1);
INSERT INTO "session_stats" VALUES('session_stats.session_local_id.2','session_stats.agent_local_id.2',2,2.25,2,2,2);
CREATE TABLE model_pricing (
  model_id TEXT PRIMARY KEY NOT NULL,
  input_per_m REAL NOT NULL,
  output_per_m REAL NOT NULL,
  cache_write_5m_per_m REAL NOT NULL,
  cache_write_1h_per_m REAL NOT NULL,
  cache_read_per_m REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'bundled',
  updated_at INTEGER NOT NULL
);
INSERT INTO "model_pricing" VALUES('model_pricing.model_id.1',1.25,1.25,1.25,1.25,1.25,'model_pricing.source.1',1);
INSERT INTO "model_pricing" VALUES('model_pricing.model_id.2',2.25,2.25,2.25,2.25,2.25,'model_pricing.source.2',2);
CREATE TABLE plans (
  id TEXT PRIMARY KEY NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(path) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions(local_id) ON DELETE SET NULL,
  work_item_id TEXT,
  plan_ref TEXT,
  title TEXT NOT NULL,
  prompt TEXT,
  status TEXT NOT NULL DEFAULT 'planned',
  planning_model TEXT,
  estimated_minutes INTEGER NOT NULL DEFAULT 0,
  agency_id TEXT,
  agency_scope TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  work_item_source_id TEXT,
  work_item_external_ref TEXT,
  work_item_title TEXT,
  brief TEXT
);
INSERT INTO "plans" VALUES('plans.id.1','projects.path.1','sessions.local_id.1','plans.work_item_id.1','plans.plan_ref.1','plans.title.1','plans.prompt.1','plans.status.1','plans.planning_model.1',1,'plans.agency_id.1','plans.agency_scope.1',1,1,1,1,'plans.work_item_source_id.1','plans.work_item_external_ref.1','plans.work_item_title.1','plans.brief.1');
INSERT INTO "plans" VALUES('plans.id.2','projects.path.2','sessions.local_id.2','plans.work_item_id.2','plans.plan_ref.2','plans.title.2','plans.prompt.2','plans.status.2','plans.planning_model.2',2,'plans.agency_id.2','plans.agency_scope.2',2,2,2,2,'plans.work_item_source_id.2','plans.work_item_external_ref.2','plans.work_item_title.2','plans.brief.2');
CREATE TABLE plan_steps (
  id TEXT PRIMARY KEY NOT NULL,
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  summary TEXT,
  instructions TEXT,
  files_in_scope TEXT NOT NULL DEFAULT '[]',
  model TEXT NOT NULL,
  agent TEXT NOT NULL,
  estimated_minutes INTEGER NOT NULL DEFAULT 0,
  actual_minutes INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  parallel INTEGER NOT NULL DEFAULT 0,
  requires_approval INTEGER NOT NULL DEFAULT 0,
  context TEXT,
  started_at INTEGER,
  completed_at INTEGER,
  failed_at INTEGER
);
INSERT INTO "plan_steps" VALUES('plan_steps.id.1','plans.id.1',1,'plan_steps.title.1','plan_steps.summary.1','plan_steps.instructions.1','[]','plan_steps.model.1','plan_steps.agent.1',1,1,'plan_steps.status.1',1,1,'plan_steps.context.1',1,1,1);
INSERT INTO "plan_steps" VALUES('plan_steps.id.2','plans.id.2',2,'plan_steps.title.2','plan_steps.summary.2','plan_steps.instructions.2','[]','plan_steps.model.2','plan_steps.agent.2',2,2,'plan_steps.status.2',2,2,'plan_steps.context.2',2,2,2);
CREATE TABLE plugin_storage (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (plugin_id, key)
);
INSERT INTO "plugin_storage" VALUES('plugin_storage.plugin_id.1','plugin_storage.key.1','plugin_storage.value.1');
INSERT INTO "plugin_storage" VALUES('plugin_storage.plugin_id.2','plugin_storage.key.2','plugin_storage.value.2');
CREATE TABLE plugin_registry (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  manifest TEXT NOT NULL,
  source TEXT NOT NULL,
  installed_at INTEGER NOT NULL,
  dev_path TEXT,
  granted_authority TEXT NOT NULL DEFAULT '{"permissions":[],"networkHosts":[],"environmentVariables":[]}',
  action_required INTEGER NOT NULL DEFAULT 0
);
INSERT INTO "plugin_registry" VALUES('plugin_registry.id.1','plugin_registry.name.1','plugin_registry.version.1',1,'plugin_registry.manifest.1','plugin_registry.source.1',1,'plugin_registry.dev_path.1','{"permissions":[],"networkHosts":[],"environmentVariables":[]}',1);
INSERT INTO "plugin_registry" VALUES('plugin_registry.id.2','plugin_registry.name.2','plugin_registry.version.2',2,'plugin_registry.manifest.2','plugin_registry.source.2',2,'plugin_registry.dev_path.2','{"permissions":[],"networkHosts":[],"environmentVariables":[]}',2);
CREATE TABLE plan_sessions (
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  step_id TEXT,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (plan_id, session_local_id)
);
INSERT INTO "plan_sessions" VALUES('plans.id.1','sessions.local_id.1','plan_sessions.step_id.1',1);
INSERT INTO "plan_sessions" VALUES('plans.id.2','sessions.local_id.2','plan_sessions.step_id.2',2);
CREATE TABLE progress_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  agent_local_id TEXT NOT NULL,
  step_id TEXT,
  state TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO "progress_reports" VALUES(1,'plans.id.1','sessions.local_id.1','progress_reports.agent_local_id.1','progress_reports.step_id.1','progress_reports.state.1','progress_reports.note.1',1);
INSERT INTO "progress_reports" VALUES(2,'plans.id.2','sessions.local_id.2','progress_reports.agent_local_id.2','progress_reports.step_id.2','progress_reports.state.2','progress_reports.note.2',2);
CREATE TABLE push_reviews (
  id TEXT PRIMARY KEY,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  agent_local_id TEXT NOT NULL,
  plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
  branch TEXT,
  base_sha TEXT NOT NULL,
  head_sha TEXT NOT NULL,
  verdict TEXT NOT NULL,
  summary TEXT NOT NULL,
  findings TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
INSERT INTO "push_reviews" VALUES('push_reviews.id.1','sessions.local_id.1','push_reviews.agent_local_id.1','plans.id.1','push_reviews.branch.1','push_reviews.base_sha.1','push_reviews.head_sha.1','push_reviews.verdict.1','push_reviews.summary.1','[]',1);
INSERT INTO "push_reviews" VALUES('push_reviews.id.2','sessions.local_id.2','push_reviews.agent_local_id.2','plans.id.2','push_reviews.branch.2','push_reviews.base_sha.2','push_reviews.head_sha.2','push_reviews.verdict.2','push_reviews.summary.2','[]',2);
CREATE TABLE usage_scan_files (
  path TEXT PRIMARY KEY,
  harness_id TEXT NOT NULL,
  ino INTEGER NOT NULL,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  offset INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT '{}',
  scanned_at INTEGER NOT NULL
);
INSERT INTO "usage_scan_files" VALUES('usage_scan_files.path.1','usage_scan_files.harness_id.1',1,1,1,1,'{}',1);
INSERT INTO "usage_scan_files" VALUES('usage_scan_files.path.2','usage_scan_files.harness_id.2',2,2,2,2,'{}',2);
CREATE TABLE usage_seen (
  key TEXT PRIMARY KEY,
  hour INTEGER NOT NULL,
  uncached_input INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write_5m INTEGER NOT NULL DEFAULT 0,
  cache_write_1h INTEGER NOT NULL DEFAULT 0,
  output INTEGER NOT NULL DEFAULT 0,
  reasoning INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
INSERT INTO "usage_seen" VALUES('usage_seen.key.1',1,1,1,1,1,1,1);
INSERT INTO "usage_seen" VALUES('usage_seen.key.2',2,2,2,2,2,2,2);
CREATE TABLE usage_hourly (
  hour INTEGER NOT NULL,
  harness_id TEXT NOT NULL,
  model TEXT NOT NULL,
  project_key TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  role_key TEXT NOT NULL DEFAULT '',
  agency_key TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT 'transcript',
  uncached_input INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write_5m INTEGER NOT NULL DEFAULT 0,
  cache_write_1h INTEGER NOT NULL DEFAULT 0,
  output INTEGER NOT NULL DEFAULT 0,
  reasoning INTEGER NOT NULL DEFAULT 0,
  requests INTEGER NOT NULL DEFAULT 0,
  reported_cost_usd REAL NOT NULL DEFAULT 0,
  computed_cost_usd REAL NOT NULL DEFAULT 0,
  unpriced_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, harness_id, model, project_key, source, role_key, agency_key, origin)
) WITHOUT ROWID;
INSERT INTO "usage_hourly" VALUES(1,'usage_hourly.harness_id.1','usage_hourly.model.1','usage_hourly.project_key.1','usage_hourly.source.1','usage_hourly.role_key.1','usage_hourly.agency_key.1','usage_hourly.origin.1',1,1,1,1,1,1,1,1.25,1.25,1);
INSERT INTO "usage_hourly" VALUES(2,'usage_hourly.harness_id.2','usage_hourly.model.2','usage_hourly.project_key.2','usage_hourly.source.2','usage_hourly.role_key.2','usage_hourly.agency_key.2','usage_hourly.origin.2',2,2,2,2,2,2,2,2.25,2.25,2);
CREATE TABLE usage_sessions (
  harness_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  model TEXT NOT NULL,
  project_key TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  cwd TEXT,
  first_ts INTEGER NOT NULL,
  last_ts INTEGER NOT NULL,
  uncached_input INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write_5m INTEGER NOT NULL DEFAULT 0,
  cache_write_1h INTEGER NOT NULL DEFAULT 0,
  output INTEGER NOT NULL DEFAULT 0,
  reasoning INTEGER NOT NULL DEFAULT 0,
  requests INTEGER NOT NULL DEFAULT 0,
  reported_cost_usd REAL NOT NULL DEFAULT 0,
  computed_cost_usd REAL NOT NULL DEFAULT 0,
  unpriced_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (harness_id, session_id, model)
) WITHOUT ROWID;
INSERT INTO "usage_sessions" VALUES('usage_sessions.harness_id.1','usage_sessions.session_id.1','usage_sessions.model.1','usage_sessions.project_key.1','usage_sessions.source.1','usage_sessions.cwd.1',1,1,1,1,1,1,1,1,1,1.25,1.25,1);
INSERT INTO "usage_sessions" VALUES('usage_sessions.harness_id.2','usage_sessions.session_id.2','usage_sessions.model.2','usage_sessions.project_key.2','usage_sessions.source.2','usage_sessions.cwd.2',2,2,2,2,2,2,2,2,2,2.25,2.25,2);
CREATE TABLE queued_messages (
  id TEXT PRIMARY KEY,
  agent_local_id TEXT NOT NULL,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  attachments TEXT NOT NULL DEFAULT '[]',
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  max_access TEXT
);
INSERT INTO "queued_messages" VALUES('queued_messages.id.1','queued_messages.agent_local_id.1','sessions.local_id.1','queued_messages.text.1','[]',1,1,'queued_messages.max_access.1');
INSERT INTO "queued_messages" VALUES('queued_messages.id.2','queued_messages.agent_local_id.2','sessions.local_id.2','queued_messages.text.2','[]',2,2,'queued_messages.max_access.2');
CREATE TABLE approvals (
  id TEXT PRIMARY KEY NOT NULL,
  agent_id TEXT NOT NULL REFERENCES agents(local_id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  request TEXT NOT NULL,
  status TEXT NOT NULL,
  decided_by TEXT,
  decision TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
INSERT INTO "approvals" VALUES('approvals.id.1','agents.local_id.1','approvals.session_id.1','approvals.request_key.1','approvals.request.1','approvals.status.1','approvals.decided_by.1','approvals.decision.1',1,1);
INSERT INTO "approvals" VALUES('approvals.id.2','agents.local_id.2','approvals.session_id.2','approvals.request_key.2','approvals.request.2','approvals.status.2','approvals.decided_by.2','approvals.decision.2',2,2);
CREATE TABLE project_trust (
  project_path TEXT NOT NULL,
  config_hash TEXT NOT NULL,
  trusted_at INTEGER NOT NULL,
  PRIMARY KEY (project_path, config_hash)
);
INSERT INTO "project_trust" VALUES('project_trust.project_path.1','project_trust.config_hash.1',1);
INSERT INTO "project_trust" VALUES('project_trust.project_path.2','project_trust.config_hash.2',2);
CREATE TABLE action_runs (
  id TEXT PRIMARY KEY NOT NULL,
  project_path TEXT NOT NULL,
  worktree_path TEXT NOT NULL,
  action_id TEXT NOT NULL,
  trigger TEXT NOT NULL,
  agent_local_id TEXT,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  exit_code INTEGER,
  url TEXT,
  output_tail TEXT NOT NULL DEFAULT ''
);
INSERT INTO "action_runs" VALUES('action_runs.id.1','action_runs.project_path.1','action_runs.worktree_path.1','action_runs.action_id.1','action_runs.trigger.1','action_runs.agent_local_id.1','action_runs.status.1',1,1,1,'action_runs.url.1','action_runs.output_tail.1');
INSERT INTO "action_runs" VALUES('action_runs.id.2','action_runs.project_path.2','action_runs.worktree_path.2','action_runs.action_id.2','action_runs.trigger.2','action_runs.agent_local_id.2','action_runs.status.2',2,2,2,'action_runs.url.2','action_runs.output_tail.2');
CREATE TABLE worktree_ports (
  worktree_path TEXT PRIMARY KEY NOT NULL,
  port_offset INTEGER NOT NULL UNIQUE
);
INSERT INTO "worktree_ports" VALUES('worktree_ports.worktree_path.1',1);
INSERT INTO "worktree_ports" VALUES('worktree_ports.worktree_path.2',2);
CREATE TABLE worktrees (
  path TEXT PRIMARY KEY NOT NULL,
  project_path TEXT NOT NULL,
  branch TEXT,
  base_ref TEXT,
  head TEXT,
  created_by_session TEXT,
  created_at INTEGER NOT NULL,
  owned INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active',
  archived_tag TEXT,
  removed_at INTEGER
);
INSERT INTO "worktrees" VALUES('worktrees.path.1','worktrees.project_path.1','worktrees.branch.1','worktrees.base_ref.1','worktrees.head.1','worktrees.created_by_session.1',1,1,'worktrees.status.1','worktrees.archived_tag.1',1);
INSERT INTO "worktrees" VALUES('worktrees.path.2','worktrees.project_path.2','worktrees.branch.2','worktrees.base_ref.2','worktrees.head.2','worktrees.created_by_session.2',2,2,'worktrees.status.2','worktrees.archived_tag.2',2);
CREATE TABLE cleanup_runs (
  id TEXT PRIMARY KEY NOT NULL,
  scope_kind TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  project_path TEXT,
  status TEXT NOT NULL,
  plan TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '{}',
  journal TEXT NOT NULL DEFAULT '[]',
  report TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER
);
INSERT INTO "cleanup_runs" VALUES('cleanup_runs.id.1','cleanup_runs.scope_kind.1','cleanup_runs.scope_id.1','cleanup_runs.project_path.1','cleanup_runs.status.1','cleanup_runs.plan.1','{}','[]','cleanup_runs.report.1',1,1);
INSERT INTO "cleanup_runs" VALUES('cleanup_runs.id.2','cleanup_runs.scope_kind.2','cleanup_runs.scope_id.2','cleanup_runs.project_path.2','cleanup_runs.status.2','cleanup_runs.plan.2','{}','[]','cleanup_runs.report.2',2,2);
CREATE TABLE remote_tokens (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  client TEXT NOT NULL,
  scopes TEXT NOT NULL,
  secret_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  expires_at INTEGER,
  revoked_at INTEGER
);
INSERT INTO "remote_tokens" VALUES('remote_tokens.id.1','remote_tokens.name.1','remote_tokens.client.1','remote_tokens.scopes.1','remote_tokens.secret_hash.1',1,1,1,1);
INSERT INTO "remote_tokens" VALUES('remote_tokens.id.2','remote_tokens.name.2','remote_tokens.client.2','remote_tokens.scopes.2','remote_tokens.secret_hash.2',2,2,2,2);
CREATE TABLE remote_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_id TEXT,
  client TEXT NOT NULL,
  action TEXT NOT NULL,
  result TEXT NOT NULL,
  address TEXT,
  created_at INTEGER NOT NULL,
  device_id TEXT
);
INSERT INTO "remote_audit" VALUES(1,'remote_audit.token_id.1','remote_audit.client.1','remote_audit.action.1','remote_audit.result.1','remote_audit.address.1',1,'remote_audit.device_id.1');
INSERT INTO "remote_audit" VALUES(2,'remote_audit.token_id.2','remote_audit.client.2','remote_audit.action.2','remote_audit.result.2','remote_audit.address.2',2,'remote_audit.device_id.2');
CREATE TABLE remote_devices (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  public_key TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,
  max_access TEXT NOT NULL,
  paired_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
INSERT INTO "remote_devices" VALUES('remote_devices.id.1','remote_devices.name.1','remote_devices.public_key.1','remote_devices.scopes.1','remote_devices.max_access.1','remote_devices.paired_by.1',1,1,1);
INSERT INTO "remote_devices" VALUES('remote_devices.id.2','remote_devices.name.2','remote_devices.public_key.2','remote_devices.scopes.2','remote_devices.max_access.2','remote_devices.paired_by.2',2,2,2);
CREATE TABLE runtime_events (
  seq INTEGER PRIMARY KEY NOT NULL,
  at INTEGER NOT NULL,
  topic TEXT NOT NULL,
  payload TEXT NOT NULL
);
INSERT INTO "runtime_events" VALUES(1,1,'runtime_events.topic.1','runtime_events.payload.1');
INSERT INTO "runtime_events" VALUES(2,2,'runtime_events.topic.2','runtime_events.payload.2');
CREATE TABLE runtime_event_log_state (
  singleton INTEGER PRIMARY KEY NOT NULL CHECK (singleton = 1),
  last_seq INTEGER NOT NULL,
  pruned_through INTEGER NOT NULL
);
INSERT INTO "runtime_event_log_state" VALUES(1,1,1);
CREATE TABLE workflow_automation (
  project_path TEXT NOT NULL REFERENCES projects(path) ON DELETE CASCADE,
  workflow_id TEXT NOT NULL,
  state TEXT NOT NULL,
  PRIMARY KEY (project_path, workflow_id)
);
INSERT INTO "workflow_automation" VALUES('projects.path.1','workflow_automation.workflow_id.1','workflow_automation.state.1');
INSERT INTO "workflow_automation" VALUES('projects.path.2','workflow_automation.workflow_id.2','workflow_automation.state.2');
CREATE TABLE workflow_runs (
  id TEXT PRIMARY KEY NOT NULL,
  project_path TEXT NOT NULL,
  project_identity TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  definition_hash TEXT NOT NULL,
  definition TEXT NOT NULL,
  trigger TEXT NOT NULL,
  inputs TEXT NOT NULL,
  status TEXT NOT NULL,
  plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
  started_at INTEGER,
  ended_at INTEGER,
  owner_pid INTEGER,
  owner_started_at TEXT,
  owner_token TEXT
);
INSERT INTO "workflow_runs" VALUES('workflow_runs.id.1','workflow_runs.project_path.1','workflow_runs.project_identity.1','workflow_runs.workflow_id.1','workflow_runs.definition_hash.1','workflow_runs.definition.1','workflow_runs.trigger.1','workflow_runs.inputs.1','workflow_runs.status.1','plans.id.1',1,1,1,'workflow_runs.owner_started_at.1','workflow_runs.owner_token.1');
INSERT INTO "workflow_runs" VALUES('workflow_runs.id.2','workflow_runs.project_path.2','workflow_runs.project_identity.2','workflow_runs.workflow_id.2','workflow_runs.definition_hash.2','workflow_runs.definition.2','workflow_runs.trigger.2','workflow_runs.inputs.2','workflow_runs.status.2','plans.id.2',2,2,2,'workflow_runs.owner_started_at.2','workflow_runs.owner_token.2');
CREATE TABLE workflow_steps (
  run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  superseded INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  output TEXT,
  error TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  PRIMARY KEY (run_id, step_id, attempt)
);
INSERT INTO "workflow_steps" VALUES('workflow_runs.id.1','workflow_steps.step_id.1',1,1,'workflow_steps.status.1','workflow_steps.output.1','workflow_steps.error.1',1,1);
INSERT INTO "workflow_steps" VALUES('workflow_runs.id.2','workflow_steps.step_id.2',2,2,'workflow_steps.status.2','workflow_steps.output.2','workflow_steps.error.2',2,2);
CREATE TABLE app_migrations (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        app_version TEXT
      );
INSERT INTO "app_migrations" VALUES(9,'agent-transcript-history','a0ae6734077b3eebeb22b8a03395a0f6885f68c4be95fd47d3212b9488c23071',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(10,'session-context','7c82a36a9e0fedaa95664ef58aadb28b5ac24c1b765435cd11a0dd56c79fcd6e',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(11,'session-response-language','efc319383f4a3d5e92381a3e511b8c5a1b3073ff1df7f81639e7c8dbda95da79',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(12,'approvals','bf1c9dcb04d74a49afd5acab8f7752ba7271f59e5046777b3294ca1cf6ed4fa0',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(13,'project-actions','162bc6fc4be96859c4cc8d474522c1b47fcddc2650dd45dbe173e9eaea5baf67',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(14,'task-cleanup','879f40c00aab20bdf34fa5d4a87648f33e9166ac2e976cebb05f96a47c388689',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(15,'turn-snapshots','9920e8c5c80d76826647fb301f6da02b811695b3d524494b06e95b813e5fb75f',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(16,'remote-access','1c3560ea84ab9d42801e048235ac17638633371144d7cf1ae98f8115e363fd4f',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(17,'workflows','652c8b8f32609d014c7b460d7bac49a13bd0e22c185f2e608d28714371b79cc6',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(18,'session-parent','954984bc76feefee3ea38540f1835c0fb455b61c45f2557566630f2579e3b0ad',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(19,'assignment-delivery','4624e7fcea77238ae3db7bad03119e7eeedaab93eaad8357afb099c8ae425845',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(20,'runtime-event-log','8f92b54d89fa41db68ebdf29cae503caae5beb5543829d1e1661a55e254be107',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(21,'remote-devices','d9209b3b8683df5ad830c8d16b2063aeae3650d37862ab1fd4d02221bf6bbc4f',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(22,'workflow-automation','bc229bb1da3b17c193fc1c8dbee2cd19a7781a6eb16487245d72657fda47683a',1760000000000,0,'fixture');
CREATE TABLE app_schema (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        epoch INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        app_version TEXT
      );
INSERT INTO "app_schema" VALUES(1,1,22,1760000000000,'fixture');
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('agency_handoffs',2);
INSERT INTO sqlite_sequence VALUES('progress_reports',2);
INSERT INTO sqlite_sequence VALUES('remote_audit',2);
CREATE INDEX review_notes_session_idx ON review_notes(session_local_id, status);
CREATE INDEX session_assignments_parent_idx ON session_assignments(parent_session_id);
CREATE INDEX plan_sessions_session_idx ON plan_sessions(session_local_id);
CREATE INDEX progress_reports_session_idx ON progress_reports(session_local_id, created_at);
CREATE INDEX progress_reports_plan_idx ON progress_reports(plan_id, created_at);
CREATE INDEX push_reviews_session_idx ON push_reviews(session_local_id, created_at);
CREATE INDEX usage_seen_hour_idx ON usage_seen(hour);
CREATE INDEX usage_hourly_model_idx ON usage_hourly(model, hour);
CREATE INDEX usage_sessions_last_idx ON usage_sessions(last_ts);
CREATE INDEX queued_messages_agent_idx ON queued_messages(agent_local_id, position);
CREATE INDEX approvals_agent_status_idx ON approvals(agent_id, status);
CREATE INDEX approvals_status_idx ON approvals(status, created_at);
CREATE INDEX action_runs_worktree_idx ON action_runs(worktree_path, started_at);
CREATE INDEX action_runs_project_idx ON action_runs(project_path, started_at);
CREATE INDEX worktrees_project_idx ON worktrees(project_path, status);
CREATE INDEX cleanup_runs_status_idx ON cleanup_runs(status, started_at);
CREATE INDEX remote_audit_created_idx ON remote_audit(created_at);
COMMIT;
