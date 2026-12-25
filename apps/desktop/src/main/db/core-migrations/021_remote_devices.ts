import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
CREATE TABLE remote_devices (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  public_key TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,
  max_access TEXT NOT NULL,
  paired_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);

ALTER TABLE remote_audit ADD COLUMN device_id TEXT;
ALTER TABLE queued_messages ADD COLUMN max_access TEXT;
`

export default defineMigration({
  id: 21,
  name: 'remote-devices',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
