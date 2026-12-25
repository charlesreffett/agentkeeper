import type { MaybeRefOrGetter } from 'vue'
import type { RuntimeId } from '@shared/runtime-identity'
import type { HarnessCapabilities, HarnessPermissionMode } from '@shared/ipc-contract'
import { t } from '@/i18n'
import { useHarnessList, useActiveHarness } from './useHarness'
import { canSwitchTarget, type LiveSessionStatus } from '@shared/ipc-contract'

export interface ModelSelectionState {
  enabled: boolean
  reason?: string
}

export function resolveModelSelectionState(
  isDraft: boolean,
  status?: LiveSessionStatus,
): ModelSelectionState {
  if (isDraft) return { enabled: true }
  if (status === 'running' || status === 'starting') {
    return { enabled: false, reason: t('shell.models.waitForTurn') }
  }
  if (canSwitchTarget(status)) return { enabled: true }
  return { enabled: false, reason: t('shell.models.selectionUnavailable') }
}

/** Read a harness's resolved capabilities in the renderer. Defaults to the
 *  active harness when no id is given. Capability lookups are optimistic while
 *  the list loads (undefined → treated as capable) so controls don't flicker
 *  disabled; the main-process backstop enforces the real constraint. */
export function useHarnessCapabilities(runtimeId: MaybeRefOrGetter<RuntimeId>) {
  const { data: harnesses } = useHarnessList(runtimeId)
  const { data: active } = useActiveHarness(runtimeId)

  function capabilities(harnessId?: string): HarnessCapabilities | undefined {
    const id = harnessId ?? active.value?.id
    return harnesses.value?.find((h) => h.id === id)?.capabilities
  }

  const agenciesCapable = (harnessId?: string): boolean =>
    capabilities(harnessId)?.agencies ?? true

  /** Modes the harness reports; empty while loading or when it takes none. */
  function permissionModes(harnessId?: string): HarnessPermissionMode[] {
    const id = harnessId ?? active.value?.id
    return harnesses.value?.find((h) => h.id === id)?.permissionModes ?? []
  }

  return { capabilities, agenciesCapable, permissionModes }
}
