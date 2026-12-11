PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE app_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      app_version TEXT
    );
INSERT INTO "app_migrations" VALUES(1,'current-schema-baseline','98391cf89e1716330c46947163779c3b95496c3c5686f38559793e7c55197902',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(2,'plugin-work-item-boundary','7be2e65a6d72d5ecf9f5c8f8a0dd194f6470c165c48cfdbe3b200d2ec6107b1f',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(3,'plugin-permission-grants','bc966178192b7f79600b52dc73cebf44250373ee7e738fab298c95532a16e028',1760000000000,0,'fixture');
INSERT INTO "app_migrations" VALUES(4,'provider-neutral-project-remotes','5f31e8728eb796eb0ddcdb62db59478ecc864003b14b3384001fb9b52e357155',1760000000000,0,'fixture');
CREATE TABLE projects (
  path TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  last_opened_at INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
, "remotes" TEXT NOT NULL DEFAULT '[]');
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
  last_user_message_at INTEGER
, "work_item_source_id" TEXT, "work_item_id" TEXT, "work_item_external_ref" TEXT);
INSERT INTO "sessions" VALUES('sessions.local_id.1','sessions.project_path.1','sessions.worktree_path.1','sessions.branch.1','sessions.model.1','sessions.effort.1','sessions.permission_mode.1','sessions.harness_id.1','sessions.initial_prompt.1','sessions.agency_name.1','sessions.agency_id.1','sessions.agency_scope.1','sessions.title.1','sessions.work_item_title.1','sessions.plan_state.1','sessions.status.1',1,1,1,'sessions.work_item_source_id.1','sessions.work_item_id.1','sessions.work_item_external_ref.1');
INSERT INTO "sessions" VALUES('sessions.local_id.2','sessions.project_path.2','sessions.worktree_path.2','sessions.branch.2','sessions.model.2','sessions.effort.2','sessions.permission_mode.2','sessions.harness_id.2','sessions.initial_prompt.2','sessions.agency_name.2','sessions.agency_id.2','sessions.agency_scope.2','sessions.title.2','sessions.work_item_title.2','sessions.plan_state.2','sessions.status.2',2,2,2,'sessions.work_item_source_id.2','sessions.work_item_id.2','sessions.work_item_external_ref.2');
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
  last_activity_at INTEGER NOT NULL
);
INSERT INTO "agents" VALUES('agents.local_id.1','sessions.local_id.1','agents.sdk_session_id.1','agents.role_id.1','agents.role_name.1',1,'agents.initial_prompt.1',1,'agents.status.1',1,1);
INSERT INTO "agents" VALUES('agents.local_id.2','sessions.local_id.2','agents.sdk_session_id.2','agents.role_id.2','agents.role_name.2',2,'agents.initial_prompt.2',2,'agents.status.2',2,2);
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
CREATE TABLE app_state (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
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
  completed_at INTEGER
, "work_item_source_id" TEXT, "work_item_external_ref" TEXT, "work_item_title" TEXT);
INSERT INTO "plans" VALUES('plans.id.1','projects.path.1','sessions.local_id.1','plans.work_item_id.1','plans.plan_ref.1','plans.title.1','plans.prompt.1','plans.status.1','plans.planning_model.1',1,'plans.agency_id.1','plans.agency_scope.1',1,1,1,1,'plans.work_item_source_id.1','plans.work_item_external_ref.1','plans.work_item_title.1');
INSERT INTO "plans" VALUES('plans.id.2','projects.path.2','sessions.local_id.2','plans.work_item_id.2','plans.plan_ref.2','plans.title.2','plans.prompt.2','plans.status.2','plans.planning_model.2',2,'plans.agency_id.2','plans.agency_scope.2',2,2,2,2,'plans.work_item_source_id.2','plans.work_item_external_ref.2','plans.work_item_title.2');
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
  dev_path TEXT
, "granted_authority" TEXT NOT NULL DEFAULT '{"permissions":[],"networkHosts":[],"environmentVariables":[]}', "action_required" INTEGER NOT NULL DEFAULT 0);
INSERT INTO "plugin_registry" VALUES('plugin_registry.id.1','plugin_registry.name.1','plugin_registry.version.1',1,'plugin_registry.manifest.1','plugin_registry.source.1',1,'plugin_registry.dev_path.1','{"permissions":[],"networkHosts":[],"environmentVariables":[]}',1);
INSERT INTO "plugin_registry" VALUES('plugin_registry.id.2','plugin_registry.name.2','plugin_registry.version.2',2,'plugin_registry.manifest.2','plugin_registry.source.2',2,'plugin_registry.dev_path.2','{"permissions":[],"networkHosts":[],"environmentVariables":[]}',2);
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('agency_handoffs',2);
COMMIT;
