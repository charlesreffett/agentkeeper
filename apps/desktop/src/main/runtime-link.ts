import { RPC_ERRORS, RpcError, type LoggedEvent } from '@agentkeeper/runtime'
import type { RuntimeEvent } from './runtime/events'
import { RemoteError } from './remote/errors'
import { internalMethod, type RuntimeModuleName } from '../shared/runtime-protocol'

export interface RuntimeTransport {
  call(method: string, params: unknown[]): Promise<unknown>
}

let transport: RuntimeTransport | null = null
const eventListeners = new Set<(event: RuntimeEvent) => void>()

/** Runtime events as they arrive over the connection, for desktop-side consumers. */
export function onRuntimeEvent(listener: (event: RuntimeEvent) => void): () => void {
  eventListeners.add(listener)
  return () => { eventListeners.delete(listener) }
}

export function dispatchRuntimeEvent(event: LoggedEvent): void {
  for (const listener of eventListeners) {
    try {
      listener(event as RuntimeEvent)
    } catch (error) {
      console.error(`[runtime-link] listener failed for ${event.topic}:`, error)
    }
  }
}

export function setRuntimeTransport(next: RuntimeTransport | null): void {
  transport = next
}

/** The connected runtime predates a method this desktop uses. */
export class RuntimeMethodMissingError extends Error {
  override name = 'RuntimeMethodMissingError'
}

/** Rebuilds error classes callers branch on; everything else stays an Error with the runtime's message. */
function localError(error: unknown): Error {
  if (error instanceof RpcError) {
    if (error.data?.name === 'RemoteError' && typeof error.data.status === 'number') {
      return new RemoteError(error.data.status as RemoteError['status'], error.message)
    }
    const plain = new Error(error.message)
    if (error.data?.name) plain.name = error.data.name
    if (error.code === RPC_ERRORS.methodNotFound) return new RuntimeMethodMissingError(error.message)
    return plain
  }
  return error instanceof Error ? error : new Error(String(error))
}

export async function callRuntime(method: string, params: unknown[] = []): Promise<unknown> {
  if (!transport) throw new Error('The AgentKeeper runtime is not connected') // i18n-ignore: startup-order bug
  try {
    return await transport.call(method, params)
  } catch (error) {
    throw localError(error)
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFunction = (...args: any[]) => any

/** A runtime module as the desktop sees it: the same functions, now async. */
export type RemoteModule<T> = {
  [K in keyof T as T[K] extends AnyFunction ? K : never]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never
}

export function runtimeModule<T>(name: RuntimeModuleName): RemoteModule<T> {
  return new Proxy({} as RemoteModule<T>, {
    get(_target, fn) {
      if (typeof fn !== 'string' || fn === 'then') return undefined
      return (...args: unknown[]) => callRuntime(internalMethod(name, fn), args)
    },
  })
}

/** For tests: serves runtime calls from modules loaded in the same process. */
export function inProcessRuntime(modules: Partial<Record<RuntimeModuleName, object>>, channels: Map<string, AnyFunction> = new Map()): RuntimeTransport {
  return {
    async call(method, params) {
      const channel = channels.get(method)
      if (channel) return channel(...params)
      const match = /^internal:(\w+)\.(\w+)$/.exec(method)
      const fn = match ? (modules[match[1] as RuntimeModuleName] as Record<string, unknown> | undefined)?.[match[2]!] : undefined
      if (typeof fn !== 'function') throw new Error(`Method not found: ${method}`) // i18n-ignore: protocol error
      return (fn as AnyFunction)(...params)
    },
  }
}
