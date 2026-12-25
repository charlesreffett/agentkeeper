import type { HostToPluginMessage } from '@agentkeeper/sdk'

/**
 * One isolated plugin backend. The desktop runs it in a hidden Chromium
 * worker, the runtime in a locked-down Node process; the host treats both as
 * the same untrusted peer.
 */
export interface PluginSandbox {
  /** Prepares the isolated environment; no plugin code runs yet. */
  start(): Promise<void>
  /** Loads the plugin, which answers with `ready`. */
  startPlugin(): void
  postMessage(message: HostToPluginMessage): void
  onMessage(listener: (message: unknown) => void): void
  onExit(listener: (code: number | null, detail?: string) => void): void
  kill(): boolean
}

export type PluginSandboxFactory = (pluginId: string, pluginSource: string, startupId: string) => PluginSandbox

export const MAX_PLUGIN_ENTRY_BYTES = 20 * 1024 * 1024
