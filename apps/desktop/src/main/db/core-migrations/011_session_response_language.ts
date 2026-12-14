import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
ALTER TABLE sessions ADD COLUMN response_language TEXT;
`

export default defineMigration({
  id: 11,
  name: 'session-response-language',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
