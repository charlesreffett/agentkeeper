import { AsyncLocalStorage } from 'node:async_hooks'

const context = new AsyncLocalStorage<{ signal: AbortSignal }>()

/** Runs a client request so the work it starts can see the request's cancellation. */
export function withRequestSignal<T>(signal: AbortSignal, work: () => T): T {
  return context.run({ signal }, work)
}

/** Aborts when the client cancels the request or disconnects. */
export function requestSignal(): AbortSignal | undefined {
  return context.getStore()?.signal
}
