import { runtimeModule } from './runtime-link'
import { LOCAL_RUNTIME_ID } from '../shared/runtime-identity'
import type * as PluginStore from './plugin-store'

/** Plugin registry and storage rows, which live in the runtime's database. */
export const pluginStore = runtimeModule<typeof PluginStore>('pluginStore', LOCAL_RUNTIME_ID)
export type { PluginRegistryRow } from './plugin-store'
