import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
CREATE TABLE runtime_events (
  seq INTEGER PRIMARY KEY NOT NULL,
  at INTEGER NOT NULL,
  topic TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE TABLE runtime_event_log_state (
  singleton INTEGER PRIMARY KEY NOT NULL CHECK (singleton = 1),
  last_seq INTEGER NOT NULL,
  pruned_through INTEGER NOT NULL
);
`

export default defineMigration({
  id: 20,
  name: 'runtime-event-log',
  revision: 1,
  checksumSource,
  up(schema) { schema.exec(checksumSource) },
})
