import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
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
`

export default defineMigration({
  id: 12,
  name: 'approvals',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
