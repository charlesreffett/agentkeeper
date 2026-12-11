import type Database from 'better-sqlite3'
import type { EpochUpgrade } from './rebuild'

/**
 * A packaged previous-epoch bridge. `createTarget` must build the frozen
 * checkpoint schema of `upgrade.toEpoch` at `targetRevision`, not the current
 * schema: with two embedded bridges, the older bridge's output is the newer
 * bridge's input.
 */
export interface EpochBridge {
  readonly upgrade: EpochUpgrade<unknown>
  readonly targetRevision: number
  readonly createTarget: (target: Database.Database, appVersion: string) => void
}

// Epoch 0 is upgraded in place by the legacy compatibility module in
// core-migrations, so it has no rebuild bridge. `pnpm db:cut-epoch` appends
// one entry here per checkpoint.
export const epochBridges: readonly EpochBridge[] = []
