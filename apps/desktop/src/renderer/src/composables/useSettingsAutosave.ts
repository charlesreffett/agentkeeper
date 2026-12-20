import { watch, type Ref } from 'vue'
import { toast } from 'vue-sonner'

export function useSettingsAutosave<T>(draft: Ref<T | null>, persist: (value: T) => Promise<unknown>) {
  let pending = Promise.resolve()
  watch(() => JSON.stringify(draft.value), (value, previous) => {
    if (draft.value === null || previous === 'null') return
    const snapshot = JSON.parse(value) as T
    pending = pending.then(() => persist(snapshot)).then(() => {}, (error: unknown) => {
      toast.error(error instanceof Error ? error.message : String(error))
    })
  }, { flush: 'sync' })
}
