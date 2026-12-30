import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
ALTER TABLE session_images ADD COLUMN bytes BLOB;
`

export default defineMigration({
  id: 23,
  name: 'binary-session-images',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
