import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
Add nullable TEXT agents.transcript_history for ordered harness and native session IDs.
`

export default defineMigration({
  id: 9,
  name: 'agent-transcript-history',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.alterTable('agents', table => table.text('transcript_history'))
  },
})
