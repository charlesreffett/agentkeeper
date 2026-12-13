import type { HarnessCapabilities } from '@agentkeeper/core'
import type { LiveSessionStatus, SetModelResult } from '../shared/ipc-contract'
import { t } from './translate'

type Rejection = Exclude<SetModelResult, { ok: true }>

export function modelSelectionRejection(
  mutability: HarnessCapabilities['modelSelection'],
  status: LiveSessionStatus,
): Rejection | null {
  if (mutability === 'draft-only') {
    return { ok: false, reason: 'model-selection-unsupported', message: t('errors.models.fixedAtStart') }
  }
  if (status === 'running' || status === 'starting') {
    if (mutability === 'turn') return null
    return { ok: false, reason: 'session-running', message: t('errors.models.waitForTurn') }
  }
  if (status === 'error' || status === 'completed' || status === 'inactive') {
    return { ok: false, reason: 'session-terminal', message: t('errors.models.terminalSession') }
  }
  return null
}
