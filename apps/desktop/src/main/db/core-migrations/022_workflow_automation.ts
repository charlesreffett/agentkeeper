import { defineMigration } from './Migration'

// Immutable once released: change the schema again with a new migration.
const checksumSource = `
CREATE TABLE workflow_automation (
  project_path TEXT NOT NULL REFERENCES projects(path) ON DELETE CASCADE,
  workflow_id TEXT NOT NULL,
  state TEXT NOT NULL,
  PRIMARY KEY (project_path, workflow_id)
);
`

export default defineMigration({
  id: 22,
  name: 'workflow-automation',
  revision: 1,
  checksumSource,
  up(schema) {
    schema.exec(checksumSource)
  },
})
