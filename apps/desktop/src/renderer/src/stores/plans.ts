import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Plan } from '@shared/ipc-contract'

export const usePlansStore = defineStore('plans', () => {
  const plans = ref<Plan[]>([])
  const loading = ref(false)

  let _key = ''
  let _promise: Promise<void> | null = null

  async function _doLoad(projectPath: string): Promise<void> {
    loading.value = true
    try {
      const loaded = await window.agentkeeper.plans.list(projectPath)
      if (projectPath === _key) plans.value = loaded
    } finally {
      if (projectPath === _key) loading.value = false
    }
  }

  function load(projectPath: string): Promise<void> {
    if (projectPath === _key && _promise) return _promise
    _key = projectPath
    _promise = _doLoad(projectPath)
    return _promise
  }

  function invalidate(): void {
    _key = ''
    _promise = null
  }

  function refresh(projectPath: string): Promise<void> {
    _key = ''
    _promise = null
    return load(projectPath)
  }

  return { plans, loading, load, invalidate, refresh }
})
