import { shallowRef } from 'vue'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'
import { useRuntimesStore } from '@/stores/runtimes'

export type FolderPurpose = 'project' | 'parent' | 'source'

export interface RemoteFolderRequest {
  runtimeId: RuntimeId
  purpose: FolderPurpose
  runtimeLabel: string
  initial: string
  resolve: (path: string | null) => void
}

// One prompt for the whole window, rendered by RemoteFolderDialog in App.vue.
const pending = shallowRef<RemoteFolderRequest | null>(null)

/**
 * Picks a folder on the machine a runtime runs on: the native picker for
 * the local runtime, a typed path checked by the runtime for a remote one.
 */
export async function chooseFolder(runtimeId: RuntimeId, purpose: FolderPurpose, initial = ''): Promise<string | null> {
  if (runtimeId === LOCAL_RUNTIME_ID) return window.agentkeeper.projects.pickFolder()
  pending.value?.resolve(null)
  return new Promise((resolve) => {
    pending.value = {
      runtimeId,
      purpose,
      runtimeLabel: useRuntimesStore().labelOf(runtimeId),
      initial,
      resolve: (path) => {
        pending.value = null
        resolve(path)
      },
    }
  })
}

export function useRemoteFolderRequest() {
  return pending
}
