import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
ALTER TABLE sessions ADD COLUMN parent_session_id TEXT;
CREATE TABLE session_assignments (
  id TEXT PRIMARY KEY NOT NULL,
  parent_session_id TEXT NOT NULL REFERENCES sessions(local_id) ON DELETE CASCADE,
  worker_session_id TEXT NOT NULL,
  status TEXT NOT NULL,
  result TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX session_assignments_parent_idx ON session_assignments(parent_session_id);
`

export default defineMigration({
  id: 18,
  name: 'session-parent',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
