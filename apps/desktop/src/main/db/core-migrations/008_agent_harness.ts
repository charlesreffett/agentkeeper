import { defineMigration } from './Migration'

const checksumSource = `
agents.harness_id, agents.model: agency roles can run on a different harness and
model than their session, and resume must use the agent's own
`

export default defineMigration({
  id: 8,
  name: 'agent-harness',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(`
ALTER TABLE agents ADD COLUMN harness_id TEXT;
ALTER TABLE agents ADD COLUMN model TEXT;
`)
  },
})
