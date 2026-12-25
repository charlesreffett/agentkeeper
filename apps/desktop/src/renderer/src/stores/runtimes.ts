import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref } from 'vue'
import type { RuntimeInfo } from '@shared/ipc-contract'
import { isRuntimeRef, LOCAL_RUNTIME_ID, runtimeOf, type RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

/** Every runtime this desktop uses. The main process owns the connections and pushes each change. */
export const useRuntimesStore = defineStore('runtimes', () => {
  const list = ref<RuntimeInfo[]>([])
  let pushed = false
  const ready = window.agentkeeper.runtime.list().then((runtimes) => { if (!pushed) list.value = runtimes }).catch(() => {})
  onScopeDispose(window.agentkeeper.runtime.onChanged((runtimes) => {
    pushed = true
    list.value = runtimes
  }))

  const byId = computed(() => new Map(list.value.map((runtime) => [runtime.id, runtime])))
  /** Machine names are noise until there is a second machine. */
  const several = computed(() => list.value.length > 1)
  /** Includes servers that are down and suspended environments: their last known lists still show. */
  const listed = computed(() => list.value.filter((runtime) => runtime.state !== 'disabled' || runtime.connection?.paused))
  const connected = computed(() => list.value.filter((runtime) => runtime.state === 'connected'))

  function labelOf(runtimeId: RuntimeId): string {
    return byId.value.get(runtimeId)?.label ?? (runtimeId === LOCAL_RUNTIME_ID ? t('shell.runtime.local') : runtimeId)
  }

  /** The local runtime restarts on its own and its calls wait, so only servers count as offline. */
  function isOffline(runtimeId: RuntimeId): boolean {
    return runtimeId !== LOCAL_RUNTIME_ID && byId.value.get(runtimeId)?.state !== 'connected'
  }

  /** A suspended environment is not a broken connection: it stays off until someone opens it. */
  function isSuspended(runtimeId: RuntimeId): boolean {
    return byId.value.get(runtimeId)?.connection?.paused === 'suspended'
  }

  function isRefOffline(ref: string | null | undefined): boolean {
    return isRuntimeRef(ref) && isOffline(runtimeOf(ref))
  }

  /** The machine a ref is on, or null when there is only this computer. */
  function machineOf(ref: string | null | undefined): string | null {
    return several.value && isRuntimeRef(ref) ? labelOf(runtimeOf(ref)) : null
  }

  /** The machine's name, and why it cannot be used right now. */
  function describe(runtimeId: RuntimeId): string {
    const machine = labelOf(runtimeId)
    if (isSuspended(runtimeId)) return t('shell.machine.suspended', { machine })
    return isOffline(runtimeId) ? t('shell.machine.offline', { machine }) : machine
  }

  return { list, ready, byId, several, listed, connected, labelOf, describe, isOffline, isSuspended, isRefOffline, machineOf }
})
