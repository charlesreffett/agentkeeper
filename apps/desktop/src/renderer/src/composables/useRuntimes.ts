import { computed, ref, watch, type Ref } from 'vue'
import { useMutation } from '@tanstack/vue-query'
import type { SshConnectionInput } from '@shared/ipc-contract'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'
import { useRuntimesStore } from '@/stores/runtimes'

/** Saved connections, for the settings page. The list itself is pushed into the runtimes store. */
export function useRuntimeConnections() {
  const save = useMutation({
    mutationFn: ({ id, input }: { id: RuntimeId | null; input: SshConnectionInput }) =>
      id ? window.agentkeeper.runtime.update(id, { ...input }) : window.agentkeeper.runtime.add({ ...input }),
  })
  const remove = useMutation({ mutationFn: (id: RuntimeId) => window.agentkeeper.runtime.remove(id) })
  const setEnabled = useMutation({
    mutationFn: ({ id, enabled }: { id: RuntimeId; enabled: boolean }) => window.agentkeeper.runtime.setEnabled(id, enabled),
  })
  const reconnect = useMutation({ mutationFn: (id: RuntimeId) => window.agentkeeper.runtime.reconnect(id) })
  return { save, remove, setEnabled, reconnect }
}

const SETTINGS_RUNTIME_KEY = 'agentkeeper:settings-runtime'

function storedRuntime(): RuntimeId {
  try { return localStorage.getItem(SETTINGS_RUNTIME_KEY) ?? LOCAL_RUNTIME_ID } catch { return LOCAL_RUNTIME_ID }
}

let chosen: Ref<RuntimeId> | null = null

/** The runtime the settings pages show, shared by all of them. Local once a chosen server is removed or turned off. */
export function useSettingsRuntime() {
  const store = useRuntimesStore()
  if (!chosen) {
    chosen = ref(storedRuntime())
    watch(chosen, (id) => {
      try { localStorage.setItem(SETTINGS_RUNTIME_KEY, id) } catch { /* Kept for this window only. */ }
    })
  }
  const selected = chosen
  const runtimeId = computed<RuntimeId>({
    get: () => store.listed.some(({ id }) => id === selected.value) || !store.list.length ? selected.value : LOCAL_RUNTIME_ID,
    set: (id) => { selected.value = id },
  })
  const offline = computed(() => store.isOffline(runtimeId.value))
  return { runtimeId, offline }
}
