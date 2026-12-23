import { runtimeModule } from '../runtime-link'
import type * as Service from './service'

/** Remote-access logic runs in the runtime; the listeners in the desktop are adapters over it. */
export const remoteService = runtimeModule<typeof Service>('remoteService')
