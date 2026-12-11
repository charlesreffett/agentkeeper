import type { Migration } from './Migration'

// Only migrations newer than the current epoch checkpoint live here; fresh
// databases use the snapshot instead. Add entries with
// `pnpm db:new-migration` so the revision constant, lockfile, and fixtures
// stay in step (docs/database-migrations.md).
export const coreMigrations: readonly Migration[] = []
