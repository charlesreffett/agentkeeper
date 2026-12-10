import { defineMigration } from './Migration'

const checksumSource = `
queued_messages: composer input sent during a run and not yet consumed by the harness
`

export default defineMigration({
  id: 7,
  name: 'queued-messages',
  revision: 1,
  checksumSource,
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
