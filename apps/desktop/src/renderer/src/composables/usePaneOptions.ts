import { computed } from 'vue'
import { t } from '@/i18n'
import { useRightPanelStore } from '@/stores/rightPanel'
import { isRuntimeRef, LOCAL_RUNTIME_ID, runtimeOf } from '@shared/runtime-identity'
import { useRuntimeSettings } from '@/composables/useSettingsQuery'
import type { RailTabId } from '@/lib/sessionRail'

export function usePaneOptions() {
  const panel = useRightPanelStore()
  const { settings } = useRuntimeSettings(() => (isRuntimeRef(panel.sessionId) ? runtimeOf(panel.sessionId) : LOCAL_RUNTIME_ID))
  return computed<{ id: RailTabId; name: string }[]>(() => [
    { id: 'files', name: t('shell.rightPanel.files') },
    { id: 'git', name: t('shell.rightPanel.gitChanges') },
    { id: 'diff', name: t('shell.diff.title') },
    { id: 'browser', name: t('shell.rightPanel.browser') },
    { id: 'terminal', name: t('shell.terminal.title') },
    ...(settings.value?.sessionOrchestrationEnabled === false ? [] : [{ id: 'subagents' as const, name: t('sessions.delegation.title') }]),
  ])
}
