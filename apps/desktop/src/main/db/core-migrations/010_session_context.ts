import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
ALTER TABLE agents ADD COLUMN handoff TEXT;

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
  PRIMARY KEY (agent_id, digest)
);
`

export default defineMigration({
  id: 10,
  name: 'session-context',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
