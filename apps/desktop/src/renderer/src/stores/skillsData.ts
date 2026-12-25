import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Skill } from '@shared/ipc-contract'
import { type ProjectScope } from '@shared/runtime-identity'

export const useSkillsDataStore = defineStore('skillsData', () => {
  const skills = ref<Skill[]>([])
  const loading = ref(false)

  let _key = ''
  let _promise: Promise<void> | null = null

  async function _doLoad(scope: ProjectScope): Promise<void> {
    loading.value = true
    try {
      const loaded = await window.agentkeeper.skills.list(scope)
      // Machines answer at different speeds; a late answer must not replace the scope chosen since.
      if (scope === _key) skills.value = loaded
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

  return { skills, loading, load, invalidate }
})
