import { defineMigration } from './Migration'

const checksumSource = `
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

export default defineMigration({
  id: 17,
  name: 'workflows',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
