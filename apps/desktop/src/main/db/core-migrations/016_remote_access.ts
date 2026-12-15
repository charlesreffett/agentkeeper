import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
CREATE TABLE remote_tokens (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  client TEXT NOT NULL,
  scopes TEXT NOT NULL,
  secret_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  expires_at INTEGER,
  revoked_at INTEGER
);

CREATE TABLE remote_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_id TEXT,
  client TEXT NOT NULL,
  action TEXT NOT NULL,
  result TEXT NOT NULL,
  address TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX remote_audit_created_idx ON remote_audit(created_at);
`

export default defineMigration({
  id: 16,
  name: 'remote-access',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
