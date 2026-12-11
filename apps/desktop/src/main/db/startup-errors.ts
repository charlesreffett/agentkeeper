import path from 'node:path'
import {
  CURRENT_SCHEMA_EPOCH,
  CURRENT_SCHEMA_REVISION,
  OLDEST_SUPPORTED_SCHEMA_EPOCH,
} from './core-migrations/current-schema'
import { DatabaseCompatibilityError } from './core-migrations/runner'
import { EpochSwapRecoveryError } from './epoch-upgrades/swap-journal'

export interface DatabaseStartupFailure {
  readonly title: string
  readonly detail: string
}

function detectedLabel(error: DatabaseCompatibilityError): string {
  return error.detected
    ? `epoch ${error.detected.epoch}, revision ${error.detected.revision}`
    : 'an unrecognized schema version'
}

/**
 * Returns user-facing recovery guidance for database failures that the
 * migration system classified before writing, or null for any other error.
 */
export function describeDatabaseStartupFailure(
  error: unknown,
  userDataPath: string,
): DatabaseStartupFailure | null {
  const databasePath = path.join(userDataPath, 'agentkeeper.db')
  const backupDirectory = path.join(userDataPath, 'backups')
  const supported = `This build supports legacy epoch ${OLDEST_SUPPORTED_SCHEMA_EPOCH} databases and epoch ${CURRENT_SCHEMA_EPOCH} through revision ${CURRENT_SCHEMA_REVISION}.`

  if (error instanceof EpochSwapRecoveryError) {
    return {
      title: 'AgentKeeper could not finish a database upgrade',
      detail: [
        'A previous database replacement was interrupted and its files are in an unexpected state.',
        'AgentKeeper preserved every database file and did not choose between them.',
        '',
        error.message,
        '',
        `Database: ${databasePath}`,
        `Backups: ${backupDirectory}`,
      ].join('\n'),
    }
  }

  if (!(error instanceof DatabaseCompatibilityError)) return null

  switch (error.reason) {
    case 'newer':
      return {
        title: 'AgentKeeper database is from a newer version',
        detail: [
          `Your database is at ${detectedLabel(error)}. ${supported}`,
          'Install the latest AgentKeeper release to open it. This database was not modified.',
          '',
          `Database: ${databasePath}`,
        ].join('\n'),
      }
    case 'unsupported-old':
      return {
        title: 'AgentKeeper database is too old for this version',
        detail: [
          `Your database is at ${detectedLabel(error)}. ${supported}`,
          'Install the bridge release named in the AgentKeeper release notes, open it once to upgrade the database, then update to this version.',
          'This database was not modified.',
          '',
          `Database: ${databasePath}`,
        ].join('\n'),
      }
    case 'divergent-history':
    case 'damaged':
      return {
        title: 'AgentKeeper database needs repair',
        detail: [
          'The database schema history does not match any released AgentKeeper build, so it was not upgraded.',
          '',
          error.message,
          '',
          `Restore a copy from ${backupDirectory} or move the database aside to start fresh.`,
          `Database: ${databasePath}`,
        ].join('\n'),
      }
  }
}
