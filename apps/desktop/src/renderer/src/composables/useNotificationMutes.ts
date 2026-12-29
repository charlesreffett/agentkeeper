import { computed } from 'vue'
import { toast } from 'vue-sonner'
import { ipcErrorMessage } from '@/lib/ipcError'
import { withMute, type NotificationMutes } from '@shared/notifications'
import { useSettingsQuery } from './useSettingsQuery'

// Each change rewrites the whole list, so they run one after another.
let saving: Promise<unknown> = Promise.resolve()

/** Projects and machines whose sessions do not alert. Their items still reach the Inbox. */
export function useNotificationMutes() {
  const { settings, saveSettings } = useSettingsQuery()
  const mutes = computed<NotificationMutes>(() => settings.value?.notificationMutes ?? { projects: [], runtimes: [] })

  function setMuted(kind: keyof NotificationMutes, target: string, muted: boolean): Promise<unknown> {
    saving = saving.then(async () => {
      const { notificationMutes } = await window.agentkeeper.settings.get()
      await saveSettings({ notificationMutes: withMute(notificationMutes, kind, target, muted) })
    }).catch((error: unknown) => { toast.error(ipcErrorMessage(error)) })
    return saving
  }

  return { mutes, setMuted }
}
