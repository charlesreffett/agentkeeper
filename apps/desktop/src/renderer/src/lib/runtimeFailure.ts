import type { RuntimeFailureKind, RuntimeInfo } from '@shared/ipc-contract'
import { t } from '@/i18n'

export function runtimeFailureText(kind: RuntimeFailureKind, route?: RuntimeInfo['kind']): string {
  switch (kind) {
    case 'identity-changed': return t('settings.runtime.failures.identityChanged')
    case 'auth': return route === 'https' ? t('settings.runtime.failures.authLink') : t('settings.runtime.failures.auth')
    case 'host-key': return route === 'https' ? t('settings.runtime.failures.certificate') : t('settings.runtime.failures.hostKey')
    case 'not-installed': return t('settings.runtime.failures.notInstalled')
    case 'environment-stopped': return t('settings.runtime.failures.environmentStopped')
    case 'runtime-older': return t('settings.runtime.failures.runtimeOlder')
    case 'runtime-newer': return t('settings.runtime.failures.runtimeNewer')
  }
}
