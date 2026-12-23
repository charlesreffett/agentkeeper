import { runtimeModule } from './runtime-link'
import type * as PluginStore from './plugin-store'

/** Plugin registry and storage rows, which live in the runtime's database. */
export const pluginStore = runtimeModule<typeof PluginStore>('pluginStore')
export type { PluginRegistryRow } from './plugin-store'
