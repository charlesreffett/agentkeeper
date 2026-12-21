import { ref } from 'vue'
import type { CleanupOptions, CleanupPlan, CleanupProgressEvent, CleanupReport, CleanupScope } from '@shared/ipc-contract'

const open = ref(false)
const scope = ref<CleanupScope | null>(null)
const plan = ref<CleanupPlan | null>(null)
const report = ref<CleanupReport | null>(null)
const progress = ref<CleanupProgressEvent | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)

// Cleanup contracts contain JSON data only. Round-trip the entire payload to
// remove nested Vue proxies as well as the reactive scope before Electron IPC.
function ipcData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function useTaskCleanup() {
  async function preview(next: CleanupScope): Promise<void> {
    scope.value = next
    open.value = true
    progress.value = null
    report.value = null
    plan.value = null
    error.value = null
    loading.value = true
    try { plan.value = await window.agentkeeper.taskCleanup.preview(ipcData(next)) }
    catch (e) { error.value = e instanceof Error ? e.message : String(e) }
    finally { loading.value = false }
  }

  async function execute(options: CleanupOptions = {}): Promise<void> {
    if (!scope.value) return
    error.value = null
    loading.value = true
    const unsubscribe = window.agentkeeper.taskCleanup.onProgress((event) => { progress.value = event })
    try { report.value = await window.agentkeeper.taskCleanup.execute(ipcData(scope.value), ipcData(options)) }
    catch (e) { error.value = e instanceof Error ? e.message : String(e) }
    finally { loading.value = false; unsubscribe() }
  }

  return { open, scope, plan, report, progress, loading, error, preview, execute }
}
