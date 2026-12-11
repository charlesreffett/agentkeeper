import { defineMigration, type Migration } from './Migration'

const legacyBaselineSql = `
CREATE TABLE IF NOT EXISTS projects (
  path TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  repo TEXT,
  last_opened_at INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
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
  work_item_key TEXT,
  work_item_title TEXT,
  plan_state TEXT,
  status TEXT NOT NULL DEFAULT 'idle',
  started_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  last_user_message_at INTEGER
);

CREATE TABLE IF NOT EXISTS agents (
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

CREATE TABLE IF NOT EXISTS agency_handoffs (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  agency_instance_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  instance_index INTEGER NOT NULL,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS cost_entries (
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

CREATE TABLE IF NOT EXISTS drafts (
  session_local_id TEXT PRIMARY KEY NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  attachments TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session_stats (
  session_local_id TEXT PRIMARY KEY NOT NULL,
  agent_local_id TEXT,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  turn_count INTEGER NOT NULL DEFAULT 0,
  in_progress_tokens INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS model_pricing (
  model_id TEXT PRIMARY KEY NOT NULL,
  input_per_m REAL NOT NULL,
  output_per_m REAL NOT NULL,
  cache_write_5m_per_m REAL NOT NULL,
  cache_write_1h_per_m REAL NOT NULL,
  cache_read_per_m REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'bundled',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS plans (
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
);

CREATE TABLE IF NOT EXISTS plan_steps (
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

CREATE TABLE IF NOT EXISTS plugin_storage (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (plugin_id, key)
);

CREATE TABLE IF NOT EXISTS plugin_registry (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  manifest TEXT NOT NULL,
  source TEXT NOT NULL,
  installed_at INTEGER NOT NULL,
  dev_path TEXT
);

CREATE TABLE IF NOT EXISTS jira_ticket_activity (
  id TEXT PRIMARY KEY,
  ticket_ref TEXT NOT NULL,
  actor TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS jira_ticket_activity_ticket_ref
  ON jira_ticket_activity(ticket_ref);

DROP TABLE IF EXISTS __drizzle_migrations;
`

const baseline = defineMigration({
  id: 1,
  name: 'current-schema-baseline',
  revision: 1,
  checksumSource: legacyBaselineSql,
  up(schema) {
    schema.exec(legacyBaselineSql)
  },
})

const pluginWorkItemBoundary = defineMigration({
  id: 2,
  name: 'plugin-work-item-boundary',
  revision: 1,
  checksumSource: `
sessions: replace work_item_key with provider-addressed work item columns
plans: add provider-addressed snapshot columns and clear ambiguous legacy work_item_id
drop jira_ticket_activity because provider persistence is not core-owned
`,
  up(schema) {
    schema.alterTable('sessions', (table) => {
      table.text('work_item_source_id')
      table.text('work_item_id')
      table.text('work_item_external_ref')
      table.dropColumn('work_item_key')
    })
    schema.alterTable('plans', (table) => {
      table.text('work_item_source_id')
      table.text('work_item_external_ref')
      table.text('work_item_title')
    })
    schema.prepare('UPDATE plans SET work_item_id = NULL').run()
    schema.dropTableIfExists('jira_ticket_activity')
  },
})

interface ManifestAuthority {
  version: 1
  permissions: string[]
  networkHosts: string[]
  environmentVariables: string[]
}

function authorityFromManifest(value: unknown): ManifestAuthority {
  const manifest = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const network = manifest.network && typeof manifest.network === 'object'
    ? manifest.network as Record<string, unknown>
    : {}
  const environment = manifest.environment && typeof manifest.environment === 'object'
    ? manifest.environment as Record<string, unknown>
    : {}
  const strings = (candidate: unknown): string[] => Array.isArray(candidate)
    ? [...new Set(candidate.filter((item): item is string => typeof item === 'string'))].sort()
    : []
  return {
    version: 1,
    permissions: strings(manifest.permissions),
    networkHosts: strings(network.hosts),
    environmentVariables: strings(environment.variables),
  }
}

const pluginPermissionGrants = defineMigration({
  id: 3,
  name: 'plugin-permission-grants',
  revision: 1,
  checksumSource: `
plugin_registry: persist the user-approved capability grant independently from the mutable manifest
plugin_registry: record when an updated plugin requires permission review before it can run
`,
  up(schema) {
    schema.alterTable('plugin_registry', (table) => {
      table.text('granted_authority').notNull().default('{"permissions":[],"networkHosts":[],"environmentVariables":[]}')
      table.integer('action_required').notNull().default(0)
    })
    const rows = schema.prepare('SELECT id, source, manifest FROM plugin_registry').all() as Array<{ id: string; source: string; manifest: string }>
    const updateBundled = schema.prepare('UPDATE plugin_registry SET granted_authority = ? WHERE id = ?')
    const requireReview = schema.prepare('UPDATE plugin_registry SET enabled = 0, action_required = 1, granted_authority = ? WHERE id = ?')
    for (const row of rows) {
      try {
        if (row.source === 'bundled') updateBundled.run(JSON.stringify(authorityFromManifest(JSON.parse(row.manifest) as unknown)), row.id)
        else requireReview.run('{"version":1,"permissions":[],"networkOrigins":[],"environmentNames":[]}', row.id)
      } catch {
        requireReview.run('{"version":1,"permissions":[],"networkOrigins":[],"environmentNames":[]}', row.id)
      }
    }
  },
})

export function legacyGithubRemote(repository: string) {
  return {
    name: 'origin',
    url: `https://github.com/${repository}`,
    provider: 'github',
    repository,
  }
}

const providerNeutralProjectRemotes = defineMigration({
  id: 4,
  name: 'provider-neutral-project-remotes',
  revision: 1,
  checksumSource: `
projects: replace the GitHub-specific repo slug with provider-neutral remote metadata
preserve existing GitHub slugs as an origin remote snapshot
`,
  up(schema) {
    schema.alterTable('projects', (table) => {
      table.text('remotes').notNull().default('[]')
    })
    const rows = schema.prepare('SELECT path, repo FROM projects WHERE repo IS NOT NULL').all() as Array<{ path: string; repo: string }>
    const update = schema.prepare('UPDATE projects SET remotes = ? WHERE path = ?')
    for (const row of rows) update.run(JSON.stringify([legacyGithubRemote(row.repo)]), row.path)
    schema.alterTable('projects', (table) => table.dropColumn('repo'))
  },
})

const planOrchestration = defineMigration({
  id: 5,
  name: 'plan-orchestration',
  revision: 1,
  checksumSource: `
plans: add a markdown brief every linked job reads
plan_sessions: link many sessions to one plan, backfilled from plans.session_id
progress_reports: append-only agent progress log
push_reviews: pre-push review receipts keyed by reviewed HEAD
`,
  up(schema) {
    schema.alterTable('plans', (table) => {
      table.text('brief')
    })
    schema.exec(`
CREATE TABLE IF NOT EXISTS plan_sessions (
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  step_id TEXT,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (plan_id, session_local_id)
);
CREATE INDEX IF NOT EXISTS plan_sessions_session_idx ON plan_sessions(session_local_id);

CREATE TABLE IF NOT EXISTS progress_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  agent_local_id TEXT NOT NULL,
  step_id TEXT,
  state TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS progress_reports_session_idx ON progress_reports(session_local_id, created_at);
CREATE INDEX IF NOT EXISTS progress_reports_plan_idx ON progress_reports(plan_id, created_at);

CREATE TABLE IF NOT EXISTS push_reviews (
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
CREATE INDEX IF NOT EXISTS push_reviews_session_idx ON push_reviews(session_local_id, created_at);
`)
    schema.exec(`
INSERT OR IGNORE INTO plan_sessions (plan_id, session_local_id, step_id, added_at)
SELECT p.id, p.session_id, NULL, p.updated_at
FROM plans p
JOIN sessions s ON s.local_id = p.session_id
WHERE p.session_id IS NOT NULL;
UPDATE plans SET session_id = NULL WHERE session_id IS NOT NULL;
`)
  },
})

const MEASURES = `
  uncached_input INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write_5m INTEGER NOT NULL DEFAULT 0,
  cache_write_1h INTEGER NOT NULL DEFAULT 0,
  output INTEGER NOT NULL DEFAULT 0,
  reasoning INTEGER NOT NULL DEFAULT 0,
  requests INTEGER NOT NULL DEFAULT 0,
  reported_cost_usd REAL NOT NULL DEFAULT 0,
  computed_cost_usd REAL NOT NULL DEFAULT 0,
  unpriced_tokens INTEGER NOT NULL DEFAULT 0`

const usage = defineMigration({
  id: 6,
  name: 'usage',
  revision: 1,
  checksumSource: `
usage_scan_files: incremental transcript read cursor and per-file parser state
usage_seen: per-call dedupe ledger with counted token channels
usage_hourly: hourly token and cost rollup by harness, model, project, source, role, agency
usage_sessions: per session and model totals for drill-through
`,
  up(schema) {
    schema.exec(`
CREATE TABLE IF NOT EXISTS usage_scan_files (
  path TEXT PRIMARY KEY,
  harness_id TEXT NOT NULL,
  ino INTEGER NOT NULL,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  offset INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT '{}',
  scanned_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_seen (
  key TEXT PRIMARY KEY,
  hour INTEGER NOT NULL,
  uncached_input INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write_5m INTEGER NOT NULL DEFAULT 0,
  cache_write_1h INTEGER NOT NULL DEFAULT 0,
  output INTEGER NOT NULL DEFAULT 0,
  reasoning INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS usage_seen_hour_idx ON usage_seen(hour);

CREATE TABLE IF NOT EXISTS usage_hourly (
  hour INTEGER NOT NULL,
  harness_id TEXT NOT NULL,
  model TEXT NOT NULL,
  project_key TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  role_key TEXT NOT NULL DEFAULT '',
  agency_key TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT 'transcript',${MEASURES},
  PRIMARY KEY (hour, harness_id, model, project_key, source, role_key, agency_key, origin)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS usage_hourly_model_idx ON usage_hourly(model, hour);

CREATE TABLE IF NOT EXISTS usage_sessions (
  harness_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  model TEXT NOT NULL,
  project_key TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  cwd TEXT,
  first_ts INTEGER NOT NULL,
  last_ts INTEGER NOT NULL,${MEASURES},
  PRIMARY KEY (harness_id, session_id, model)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS usage_sessions_last_idx ON usage_sessions(last_ts);
`)
  },
})

const queuedMessages = defineMigration({
  id: 7,
  name: 'queued-messages',
  revision: 1,
  checksumSource: `
queued_messages: composer input sent during a run and not yet consumed by the harness
`,
  up(schema) {
    schema.exec(`
CREATE TABLE IF NOT EXISTS queued_messages (
  id TEXT PRIMARY KEY,
  agent_local_id TEXT NOT NULL,
  session_local_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  attachments TEXT NOT NULL DEFAULT '[]',
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS queued_messages_agent_idx ON queued_messages(agent_local_id, position);
`)
  },
})

const agentHarness = defineMigration({
  id: 8,
  name: 'agent-harness',
  revision: 1,
  checksumSource: `
agents.harness_id, agents.model: agency roles can run on a different harness and
model than their session, and resume must use the agent's own
`,
  up(schema) {
    schema.exec(`
ALTER TABLE agents ADD COLUMN harness_id TEXT;
ALTER TABLE agents ADD COLUMN model TEXT;
`)
  },
})

export const legacyEpoch0Migrations: readonly Migration[] = [
  baseline,
  pluginWorkItemBoundary,
  pluginPermissionGrants,
  providerNeutralProjectRemotes,
  planOrchestration,
  usage,
  queuedMessages,
  agentHarness,
]
