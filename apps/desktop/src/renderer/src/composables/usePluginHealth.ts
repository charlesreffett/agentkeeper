import { onMounted, onUnmounted, ref } from 'vue'
import type { Ref } from 'vue'
import type { RuntimeId } from '@shared/runtime-identity'

export function usePluginHealth(runtimeId: RuntimeId, pluginId: string): { isHealthy: Ref<boolean> } {
  const isHealthy = ref(true)
  let cleanup: (() => void) | null = null

  onMounted(() => {
    cleanup = window.agentkeeper.plugins.onEvent((event, payload, source) => {
      if (source !== null && source !== runtimeId) return
      const p = payload as { pluginId?: string }
      if (p?.pluginId !== pluginId) return
      if (event === 'plugin.unhealthy') isHealthy.value = false
      else if (event === 'plugin.healthy') isHealthy.value = true
    })
  })

  onUnmounted(() => {
    cleanup?.()
    cleanup = null
  })

  return { isHealthy }
}
