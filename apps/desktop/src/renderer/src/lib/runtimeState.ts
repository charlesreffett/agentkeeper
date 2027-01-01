import type { RuntimeInfo } from '@shared/ipc-contract'
import { t } from '@/i18n'

export function runtimeStateLabel(runtime: RuntimeInfo): string {
  switch (runtime.state) {
    case 'connected': return t('settings.runtime.stateConnected')
    case 'reconnecting': case 'restarting': return t('settings.runtime.stateReconnecting')
    case 'failed': return t('settings.runtime.stateFailed')
    case 'disabled': return runtime.connection?.paused === 'suspended' ? t('environments.state.suspended') : t('settings.runtime.stateDisabled')
    default: return t('settings.runtime.stateConnecting')
  }
}

const DOTS: Partial<Record<RuntimeInfo['state'], string>> = { connected: 'bg-emerald-500', failed: 'bg-destructive', disabled: 'bg-muted-foreground/40' }
export const runtimeDotClass = (runtime: RuntimeInfo) => DOTS[runtime.state] ?? 'bg-amber-500'

/** How the app reaches it, or why it cannot. Short enough for a card. */
export function runtimeRouteLabel(runtime: RuntimeInfo): string {
  if (runtime.state !== 'connected') return runtimeStateLabel(runtime)
  return runtime.kind === 'local' ? t('settings.machineLinks.local') : runtime.kind === 'https' ? 'HTTPS' : 'SSH' // i18n-ignore: protocol names
}
