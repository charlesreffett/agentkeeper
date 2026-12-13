import { jsonLines, spawnHarnessProcess } from './cli-process'
import { t } from '../translate'

export const APP_SERVER_TIMEOUT_MS = 20_000

export type CodexAppServerCall = (method: string, params?: Record<string, unknown>) => Promise<unknown>

function record(obj: unknown): Record<string, unknown> | null {
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj as Record<string, unknown> : null
}

/** Runs `work` against a short-lived `codex app-server`. Read-only queries go
 *  through it because it answers without starting a thread or spending tokens. */
export async function withCodexAppServer<T>(
  bin: string,
  env: Record<string, string>,
  work: (call: CodexAppServerCall) => Promise<T>,
  timeoutMs = APP_SERVER_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const child = spawnHarnessProcess(bin, ['app-server'], { env, signal: controller.signal })
  let spawnError: Error | null = null
  child.on('error', (error) => { spawnError ??= error })
  child.stderr.resume()

  let nextId = 1
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  const failAll = (error: Error) => {
    for (const { reject } of pending.values()) reject(error)
    pending.clear()
  }
  const call: CodexAppServerCall = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`)
  })

  const reader = (async () => {
    for await (const raw of jsonLines(child.stdout)) {
      const message = record(raw)
      const id = message?.['id']
      if (typeof id !== 'number' || !pending.has(id)) continue
      const waiter = pending.get(id)!
      pending.delete(id)
      const error = record(message!['error'])
      if (error) waiter.reject(new Error(typeof error['message'] === 'string' ? error['message'] : t('harness.errors.codexRejected')))
      else waiter.resolve(message!['result'])
    }
    failAll(controller.signal.aborted
      ? new Error(t('errors.codexAppServer.codexAppServerDidNotRespond'))
      : spawnError ?? new Error(t('errors.codexAppServer.codexAppServerExitedBeforeResponding')))
  })()
  reader.catch((error: unknown) => failAll(error instanceof Error ? error : new Error(String(error))))

  try {
    await call('initialize', { clientInfo: { name: 'agentkeeper', version: '0' } })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized' })}\n`)
    return await work(call)
  } finally {
    clearTimeout(timer)
    child.kill()
  }
}
