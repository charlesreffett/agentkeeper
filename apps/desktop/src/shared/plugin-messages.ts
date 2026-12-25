/** UI contributions a plugin backend sends to the renderer, from whichever process it runs in. */
export type PluginUiMessage =
  | { action: 'add'; pluginId: string; registrationId: string; slot: string; contribution: unknown }
  | { action: 'remove'; pluginId: string; registrationId: string }

export interface PluginProject {
  path: string
  name: string
  remotes: Array<{ name: string; url: string; provider?: string; repository?: string }>
}

/** Plugin and app events the renderer listens to, relayed from the bus of either process. */
export const RELAYED_PLUGIN_EVENTS = [
  'plugin.healthy',
  'plugin.unhealthy',
  'plugin.activated',
  'plugin.deactivated',
  'plugin.updated',
  'plugin.uninstalled',
  'task.selected',
  'job.started',
  'job.completed',
  'job.failed',
  'session.started',
  'session.completed',
  'settings.changed',
] as const

export type RelayedPluginEvent = (typeof RELAYED_PLUGIN_EVENTS)[number]

/** Every connected client sees these, so a settings change is announced without the settings. */
export function relayedPluginPayload(event: RelayedPluginEvent, payload: unknown): unknown {
  return event === 'settings.changed' ? { pluginId: (payload as { pluginId: string }).pluginId } : payload
}
