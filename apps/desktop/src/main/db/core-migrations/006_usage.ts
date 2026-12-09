import { defineMigration } from './Migration'

const checksumSource = `
usage_scan_files: incremental transcript read cursor and per-file parser state
usage_seen: per-call dedupe ledger with counted token channels
usage_hourly: hourly token and cost rollup by harness, model, project, source, role, agency
usage_sessions: per session and model totals for drill-through
`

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

export default defineMigration({
  id: 6,
  name: 'usage',
  revision: 1,
  checksumSource,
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
