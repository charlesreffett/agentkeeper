import { runtimeModule } from '../runtime-link'
import { LOCAL_RUNTIME_ID } from '../../shared/runtime-identity'
import type * as Service from './service'

/** Remote-access logic runs in the runtime; the listeners in the desktop are adapters over it. */
export const remoteService = runtimeModule<typeof Service>('remoteService', LOCAL_RUNTIME_ID)
