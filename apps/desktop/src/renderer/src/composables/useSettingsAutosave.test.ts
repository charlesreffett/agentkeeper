import { effectScope, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useSettingsAutosave } from './useSettingsAutosave'

vi.mock('vue-sonner', () => ({ toast: { error: vi.fn() } }))

const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }

describe('settings autosave', () => {
  it('skips hydration and persists independent snapshots in order after navigation', async () => {
    const scope = effectScope()
    const draft = ref<{ enabled: boolean } | null>(null)
    let release!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const persist = vi.fn().mockImplementationOnce(() => blocked).mockResolvedValue(undefined)
    scope.run(() => useSettingsAutosave(draft, persist))
    draft.value = { enabled: false }
    await settle()
    expect(persist).not.toHaveBeenCalled()
    draft.value.enabled = true
    await settle()
    draft.value.enabled = false
    scope.stop()
    expect(persist).toHaveBeenCalledTimes(1)
    expect(persist).toHaveBeenCalledWith({ enabled: true })
    release()
    await settle()
    expect(persist).toHaveBeenLastCalledWith({ enabled: false })
  })

  it('continues saving after a failed write', async () => {
    const scope = effectScope()
    const draft = ref<{ value: number } | null>(null)
    const persist = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
    scope.run(() => useSettingsAutosave(draft, persist))
    draft.value = { value: 0 }
    draft.value.value = 1
    draft.value.value = 2
    await settle()
    expect(persist).toHaveBeenCalledTimes(2)
    expect(persist).toHaveBeenLastCalledWith({ value: 2 })
    scope.stop()
  })
})
