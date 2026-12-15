import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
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

`

export default defineMigration({
  id: 15,
  name: 'turn-snapshots',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
