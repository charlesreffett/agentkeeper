import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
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
`

export default defineMigration({
  id: 13,
  name: 'project-actions',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
