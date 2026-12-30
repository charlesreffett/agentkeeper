import type Database from 'better-sqlite3'

export const CURRENT_SCHEMA_EPOCH = 1
export const OLDEST_SUPPORTED_SCHEMA_EPOCH = 0
export const CURRENT_EPOCH_BASELINE_REVISION = 8
export const CURRENT_SCHEMA_REVISION = 23
export const MAX_ACTIVE_MIGRATIONS = 25
export const SUPPORTED_PREVIOUS_EPOCHS = 2

export interface SnapshotMigrationRecord {
  readonly id: number
  readonly name: string
  readonly checksum: string
}

export interface CurrentSchemaBootstrapOptions {
  readonly revision?: number
  readonly snapshotMigrations?: readonly SnapshotMigrationRecord[]
}

export const currentSchemaSql = `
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
CREATE INDEX review_notes_session_idx ON review_notes(session_local_id, status);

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

CREATE TABLE projects (
  path TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  last_opened_at INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  remotes TEXT NOT NULL DEFAULT '[]'
);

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

CREATE TABLE session_assignments (
  id TEXT PRIMARY KEY NOT NULL,
  parent_session_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  worker_session_id TEXT NOT NULL,
  status TEXT NOT NULL,
  result TEXT,
  created_at INTEGER NOT NULL,
  delivery TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX session_assignments_parent_idx ON session_assignments(parent_session_id);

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

CREATE TABLE agency_handoffs (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  agency_instance_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  instance_index INTEGER NOT NULL,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE session_context (
  agent_id TEXT PRIMARY KEY NOT NULL REFERENCES agents(local_id) ON DELETE CASCADE,
  notes TEXT,
  checkpoint TEXT,
  pending TEXT,
  recovery TEXT
);

CREATE TABLE session_images (
  agent_id TEXT NOT NULL REFERENCES agents(local_id) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  source TEXT NOT NULL,
  bytes BLOB,
  PRIMARY KEY (agent_id, digest)
);

CREATE TABLE app_state (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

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

CREATE TABLE drafts (
  session_local_id TEXT PRIMARY KEY NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  attachments TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE session_stats (
  session_local_id TEXT PRIMARY KEY NOT NULL,
  agent_local_id TEXT,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  turn_count INTEGER NOT NULL DEFAULT 0,
  in_progress_tokens INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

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

CREATE TABLE plugin_storage (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (plugin_id, key)
);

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

CREATE TABLE plan_sessions (
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  step_id TEXT,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (plan_id, session_local_id)
);
CREATE INDEX plan_sessions_session_idx ON plan_sessions(session_local_id);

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
CREATE INDEX progress_reports_session_idx ON progress_reports(session_local_id, created_at);
CREATE INDEX progress_reports_plan_idx ON progress_reports(plan_id, created_at);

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
CREATE INDEX push_reviews_session_idx ON push_reviews(session_local_id, created_at);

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
CREATE INDEX usage_seen_hour_idx ON usage_seen(hour);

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
CREATE INDEX usage_hourly_model_idx ON usage_hourly(model, hour);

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
CREATE INDEX usage_sessions_last_idx ON usage_sessions(last_ts);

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
CREATE INDEX queued_messages_agent_idx ON queued_messages(agent_local_id, position);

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

CREATE INDEX approvals_agent_status_idx ON approvals(agent_id, status);
CREATE INDEX approvals_status_idx ON approvals(status, created_at);

CREATE TABLE project_trust (
  project_path TEXT NOT NULL,
  config_hash TEXT NOT NULL,
  trusted_at INTEGER NOT NULL,
  PRIMARY KEY (project_path, config_hash)
);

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

CREATE INDEX action_runs_worktree_idx ON action_runs(worktree_path, started_at);
CREATE INDEX action_runs_project_idx ON action_runs(project_path, started_at);

CREATE TABLE worktree_ports (
  worktree_path TEXT PRIMARY KEY NOT NULL,
  port_offset INTEGER NOT NULL UNIQUE
);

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

CREATE INDEX worktrees_project_idx ON worktrees(project_path, status);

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

CREATE INDEX cleanup_runs_status_idx ON cleanup_runs(status, started_at);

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

CREATE INDEX remote_audit_created_idx ON remote_audit(created_at);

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

CREATE TABLE runtime_events (
  seq INTEGER PRIMARY KEY NOT NULL,
  at INTEGER NOT NULL,
  topic TEXT NOT NULL,
  payload TEXT NOT NULL
);

CREATE TABLE runtime_event_log_state (
  singleton INTEGER PRIMARY KEY NOT NULL CHECK (singleton = 1),
  last_seq INTEGER NOT NULL,
  pruned_through INTEGER NOT NULL
);

CREATE TABLE workflow_automation (
  project_path TEXT NOT NULL REFERENCES projects(path) ON DELETE CASCADE,
  workflow_id TEXT NOT NULL,
  state TEXT NOT NULL,
  PRIMARY KEY (project_path, workflow_id)
);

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
`

export function createCurrentSchema(
  db: Database.Database,
  appVersion: string,
  options: CurrentSchemaBootstrapOptions = {},
): void {
  const revision = options.revision ?? CURRENT_SCHEMA_REVISION
  const snapshotMigrations = options.snapshotMigrations ?? []
  const create = db.transaction(() => {
    db.exec(currentSchemaSql)
    db.exec(`
      CREATE TABLE IF NOT EXISTS app_migrations (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        app_version TEXT
      );
      CREATE TABLE IF NOT EXISTS app_schema (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        epoch INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        app_version TEXT
      );
    `)
    db.prepare(`
      INSERT INTO app_schema (singleton, epoch, revision, updated_at, app_version)
      VALUES (1, ?, ?, ?, ?)
    `).run(CURRENT_SCHEMA_EPOCH, revision, Date.now(), appVersion)
    const recordSnapshotMigration = db.prepare(`
      INSERT INTO app_migrations (id, name, checksum, applied_at, duration_ms, app_version)
      VALUES (?, ?, ?, ?, 0, ?)
    `)
    for (const migration of snapshotMigrations) {
      recordSnapshotMigration.run(
        migration.id,
        migration.name,
        migration.checksum,
        Date.now(),
        appVersion,
      )
    }
    const violations = db.pragma('foreign_key_check') as unknown[]
    if (violations.length > 0) {
      throw new Error(`Fresh schema caused ${violations.length} foreign-key violation(s)`)
    }
  })
  create()
}
