import { computed } from 'vue'
import { t } from '@/i18n'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import type { RailTabId } from '@/lib/sessionRail'

export function usePaneOptions() {
  const { settings } = useSettingsQuery()
  return computed<{ id: RailTabId; name: string }[]>(() => [
    { id: 'files', name: t('shell.rightPanel.files') },
    { id: 'git', name: t('shell.rightPanel.gitChanges') },
    { id: 'diff', name: t('shell.diff.title') },
    { id: 'browser', name: t('shell.rightPanel.browser') },
    { id: 'terminal', name: t('shell.terminal.title') },
    ...(settings.value?.sessionOrchestrationEnabled === false ? [] : [{ id: 'subagents' as const, name: t('sessions.delegation.title') }]),
  ])
}
