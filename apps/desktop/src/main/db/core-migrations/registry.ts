import type { Migration } from './Migration'

// The active registry contains only migrations newer than the current epoch
// checkpoint. Revisions 1-8 are retained as a single legacy compatibility
// module and are not replayed for a fresh database.
export const coreMigrations: readonly Migration[] = []
