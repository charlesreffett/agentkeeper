import { defineMigration } from './Migration'

const checksumSource = `
ALTER TABLE session_assignments ADD COLUMN delivery TEXT NOT NULL DEFAULT 'pending';
UPDATE session_assignments SET delivery = 'collected' WHERE status NOT IN ('queued', 'running');
`

export default defineMigration({
  id: 19,
  name: 'assignment-delivery',
  revision: 1,
  checksumSource,
  up(schema) { schema.exec(checksumSource) },
})
