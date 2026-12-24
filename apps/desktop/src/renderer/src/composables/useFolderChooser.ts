import { shallowRef } from 'vue'

export type FolderPurpose = 'project' | 'parent' | 'source'

export interface RemoteFolderRequest {
  purpose: FolderPurpose
  runtimeLabel: string
  initial: string
  resolve: (path: string | null) => void
}

// One prompt for the whole window, rendered by RemoteFolderDialog in App.vue.
const pending = shallowRef<RemoteFolderRequest | null>(null)

/**
 * Picks a folder on the machine the runtime runs on: the native picker for
 * the local runtime, a typed path checked by the runtime for a remote one.
 */
export async function chooseFolder(purpose: FolderPurpose, initial = ''): Promise<string | null> {
  const info = await window.agentkeeper.runtime.info()
  if (info.connection.kind === 'local') return window.agentkeeper.projects.pickFolder()
  pending.value?.resolve(null)
  return new Promise((resolve) => {
    pending.value = {
      purpose,
      runtimeLabel: info.label,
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
