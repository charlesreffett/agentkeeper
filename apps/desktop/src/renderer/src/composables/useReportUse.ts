import { onBeforeUnmount, onMounted, toValue, type MaybeRefOrGetter } from 'vue'
import type { RuntimeId } from '@shared/runtime-identity'
import { useRuntimesStore } from '@/stores/runtimes'

const REPORT_EVERY_MS = 60_000
const INPUT = ['pointerdown', 'keydown', 'wheel'] as const

/** Tells a disposable environment that someone is reading or typing here, which its own requests cannot show. */
export function useReportUse(runtimeId: MaybeRefOrGetter<RuntimeId>): void {
  const runtimes = useRuntimesStore()
  let reported = { id: '', at: 0 }
  const report = () => {
    const id = toValue(runtimeId)
    if (reported.id === id && Date.now() - reported.at < REPORT_EVERY_MS) return
    const runtime = runtimes.byId.get(id)
    if (runtime?.state !== 'connected' || !runtime.connection?.environment) return
    reported = { id, at: Date.now() }
    void window.agentkeeper.runtime.reportUse(id).catch(() => {})
  }
  onMounted(() => { for (const type of INPUT) window.addEventListener(type, report, { capture: true, passive: true }) })
  onBeforeUnmount(() => { for (const type of INPUT) window.removeEventListener(type, report, { capture: true }) })
}
