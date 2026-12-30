import { ref } from 'vue'
export const globalSearchOpen = ref(false)
export function openGlobalSearch() { globalSearchOpen.value = true }
export const pendingSearch = ref<{ sessionId: string; agentId?: string; query: string } | null>(null)
