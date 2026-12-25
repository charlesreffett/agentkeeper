import { defineStore } from 'pinia'
import { onScopeDispose, ref } from 'vue'
import type { SlashCommand } from '@shared/ipc-contract'
import { runtimeOf, type ProjectScope } from '@shared/runtime-identity'

export const useCommandsDataStore = defineStore('commandsData', () => {
  const commands = ref<SlashCommand[]>([])
  const loading = ref(false)

  let _key = ''
  let _promise: Promise<void> | null = null

  async function _doLoad(scope: ProjectScope): Promise<void> {
    loading.value = true
    try {
      const loaded = await window.agentkeeper.commands.list(scope)
      // Machines answer at different speeds; a late answer must not replace the scope chosen since.
      if (scope === _key) commands.value = loaded
    } finally {
      if (scope === _key) loading.value = false
    }
  }

  function load(scope: ProjectScope): Promise<void> {
    if (scope === _key && _promise) return _promise
    _key = scope
    _promise = _doLoad(scope)
    return _promise
  }

  function invalidate(): void {
    _key = ''
    _promise = null
  }

  // Reload whenever Claude Code installs or removes a plugin (live update).
  const unsubChanged = window.agentkeeper.commands.onChanged((runtimeId) => {
    const key = _key
    if (key && runtimeOf(key) === runtimeId) {
      invalidate()
      void load(key)
    }
  })
  onScopeDispose(unsubChanged)

  return { commands, loading, load, invalidate }
})
