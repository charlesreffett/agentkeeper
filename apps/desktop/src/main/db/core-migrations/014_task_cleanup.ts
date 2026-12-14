import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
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
`

export default defineMigration({
  id: 14,
  name: 'task-cleanup',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
