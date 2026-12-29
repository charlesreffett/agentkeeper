import { liveServerUrls as projectLiveServerUrls } from '../project-actions'
import { setRuntimeLocale } from './locale'
import { pluginLocaleChanged } from './plugin-service'
import type { ProviderEvent } from '../../shared/workflow'
import { providerEvent } from './provider-events'

export function liveServerUrls(): string[] {
  return projectLiveServerUrls()
}

export function localeChanged(locale: string, formatLocale?: string): void {
  setRuntimeLocale(locale, formatLocale)
  pluginLocaleChanged()
}

/** Events from plugins the desktop runs that drive runtime work. */
export function pluginEvent(event: ProviderEvent, payload: unknown): Promise<void> {
  return providerEvent(event, payload)
}
