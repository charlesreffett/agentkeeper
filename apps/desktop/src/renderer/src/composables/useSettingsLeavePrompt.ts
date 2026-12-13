import type { ComputedRef } from 'vue'
import { t } from '@/i18n'
import { onBeforeRouteLeave } from 'vue-router'

export function useSettingsLeavePrompt(isDirty: ComputedRef<boolean>, save: () => Promise<void>) {
  onBeforeRouteLeave(async () => {
    if (!isDirty.value) return true
    const shouldSave = window.confirm(
      t('settings.leavePrompt'),
    )
    if (shouldSave) await save()
    return true
  })
}
