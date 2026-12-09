export type HarnessFailureKind = 'usage_limit' | 'auth' | 'config' | 'transient'

export interface HarnessFailure {
  kind: HarnessFailureKind
  /** Respawning cannot fix usage, auth, or configuration failures — retrying
   *  only burns attempts and hides the real cause behind a reconnect banner. */
  retryable: boolean
  message: string
}

const MAX_MESSAGE_LENGTH = 400

const USAGE_LIMIT = /usage limit|insufficient[ _-]quota|credit balance|out of credits|insufficient[ _-]credits|purchase more credits/i
const AUTH = /\b401\b|\b403\b|unauthori[sz]ed|forbidden|not (logged|signed) in|invalid (api[ _-]?key|x-api-key|token)|authentication (failed|required|error)|(run|please) `?\w+ login`?|token (has )?expired/i
const CONFIG = /binary not found|\bENOENT\b|can't run agencies|unknown model|model .* (not found|does not exist|not supported)/i

export function classifyHarnessFailure(err: unknown): HarnessFailure {
  const raw = err instanceof Error ? err.message : String(err)
  const message = raw.length > MAX_MESSAGE_LENGTH ? `${raw.slice(0, MAX_MESSAGE_LENGTH)}…` : raw
  if (USAGE_LIMIT.test(raw)) return { kind: 'usage_limit', retryable: false, message: `Usage limit reached — ${message}` }
  if (AUTH.test(raw)) return { kind: 'auth', retryable: false, message: `Authentication failed — ${message}` }
  if (CONFIG.test(raw)) return { kind: 'config', retryable: false, message }
  return { kind: 'transient', retryable: true, message }
}

/** Harnesses such as Claude report terminal provider failures as result
 * events rather than rejected streams. Normalize those events so the shared
 * reconnect and terminal-error policy sees them too. */
export function harnessResultFailure(event: unknown): string | undefined {
  if (!event || typeof event !== 'object') return undefined
  const result = event as Record<string, unknown>
  if (result['type'] !== 'result') return undefined
  const subtype = typeof result['subtype'] === 'string' ? result['subtype'] : ''
  if (result['is_error'] !== true && !subtype.startsWith('error')) return undefined

  const errors = Array.isArray(result['errors'])
    ? result['errors'].filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    : []
  if (errors.length) return errors.join('\n')
  if (typeof result['error'] === 'string' && result['error'].trim()) return result['error'].trim()
  return `Harness turn failed${subtype ? ` (${subtype})` : ''}`
}

export const MAX_RECONNECT_ATTEMPTS = 5

export function reconnectDelayMs(attempt: number): number {
  return Math.min(Math.pow(2, attempt) * 500, 30_000)
}

/** Sent in place of the original prompt when the crashed turn had already
 *  produced output: replaying the prompt would redo finished tool work. */
export function continuationPrompt(failure: HarnessFailure): string {
  return [
    'Your previous turn was interrupted because the agent process exited unexpectedly',
    `(${failure.message}).`,
    'Check what you already completed, then continue the task from where you left off.',
  ].join(' ')
}
