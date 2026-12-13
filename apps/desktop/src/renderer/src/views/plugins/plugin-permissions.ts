import { t } from '@/i18n'
import type { MessageKey } from '@shared/i18n/messages'

const PERMISSION_KEYS: Record<string, MessageKey> = {
  workItems: 'plugins.permission.workItems',
  secrets: 'plugins.permission.secrets',
  commands: 'plugins.permission.commands',
  ui: 'plugins.permission.ui',
  background: 'plugins.permission.background',
  network: 'plugins.permission.network',
  projects: 'plugins.permission.projects',
  nativeProcess: 'plugins.permission.nativeProcess',
  environment: 'plugins.permission.environment',
}

/**
 * Human description of a manifest permission. `declaredBelow` is for views
 * that list the declared variables right after the permission.
 */
export function permissionLabel(permission: string, variant: 'default' | 'declaredBelow' = 'default'): string {
  if (permission === 'environment' && variant === 'declaredBelow') return t('plugins.permission.environmentDeclaredBelow')
  const key = PERMISSION_KEYS[permission]
  return key ? t(key) : permission
}
