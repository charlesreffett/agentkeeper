import path from 'node:path'
import {
  CURRENT_SCHEMA_EPOCH,
  CURRENT_SCHEMA_REVISION,
  OLDEST_SUPPORTED_SCHEMA_EPOCH,
} from './core-migrations/current-schema'
import { DatabaseCompatibilityError } from './core-migrations/runner'
import { EpochSwapRecoveryError } from './epoch-upgrades/swap-journal'
import { t } from '../translate'

export interface DatabaseStartupFailure {
  readonly title: string
  readonly detail: string
}

function detectedLabel(error: DatabaseCompatibilityError): string {
  return error.detected
    ? t('errors.database.version', { epoch: error.detected.epoch, revision: error.detected.revision })
    : t('errors.database.unrecognizedVersion')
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
  const supported = t('errors.database.supported', { oldest: OLDEST_SUPPORTED_SCHEMA_EPOCH, current: CURRENT_SCHEMA_EPOCH, revision: CURRENT_SCHEMA_REVISION })

  if (error instanceof EpochSwapRecoveryError) {
    return {
      title: t('errors.database.interruptedTitle'),
      detail: [
        t('errors.database.interruptedDetail'),
        t('errors.database.interruptedPreserved'),
        '',
        error.message,
        '',
        t('errors.database.path', { path: databasePath }),
        t('errors.database.backups', { path: backupDirectory }),
      ].join('\n'),
    }
  }

  if (!(error instanceof DatabaseCompatibilityError)) return null

  switch (error.reason) {
    case 'newer':
      return {
        title: t('errors.database.newerTitle'),
        detail: [
          t('errors.database.yourVersion', { version: detectedLabel(error), supported }),
          t('errors.database.newerDetail'),
          '',
          t('errors.database.path', { path: databasePath }),
        ].join('\n'),
      }
    case 'unsupported-old':
      return {
        title: t('errors.database.olderTitle'),
        detail: [
          t('errors.database.yourVersion', { version: detectedLabel(error), supported }),
          t('errors.database.olderDetail'),
          t('errors.database.notModified'),
          '',
          t('errors.database.path', { path: databasePath }),
        ].join('\n'),
      }
    case 'divergent-history':
    case 'damaged':
      return {
        title: t('errors.database.repairTitle'),
        detail: [
          t('errors.database.repairDetail'),
          '',
          error.message,
          '',
          t('errors.database.repairRestore', { path: backupDirectory }),
          t('errors.database.path', { path: databasePath }),
        ].join('\n'),
      }
  }
}
