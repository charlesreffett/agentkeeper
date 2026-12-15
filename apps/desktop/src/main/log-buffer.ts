import { inspect } from 'node:util'
import { redactText } from './remote/redact'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogEntry {
  seq: number
  ts: number
  level: LogLevel
  /** Subsystem taken from a leading `[tag]`; 'main' when there is none. */
  source: string
  message: string
}

export interface LogQuery {
  /** Epoch ms; only newer entries are returned. */
  since?: number
  /** Minimum severity. */
  level?: LogLevel
  /** Case-insensitive substring of the source or message. */
  filter?: string
  limit?: number
}

const SEVERITY: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }
const MAX_MESSAGE = 8_000
const TAG = /^\[([\w:.-]{1,40})\]\s*/

export class LogBuffer {
  private entries: LogEntry[] = []
  private next = 0
  private seq = 0

  constructor(private readonly capacity = 5_000) {}

  push(level: LogLevel, message: string, ts = Date.now()): void {
    const tag = TAG.exec(message)
    // Redact before cutting, so a secret is never split into an unrecognizable half.
    const body = redactText(tag ? message.slice(tag[0].length) : message)
    const entry: LogEntry = {
      seq: ++this.seq,
      ts,
      level,
      source: tag?.[1] ?? 'main',
      message: body.length > MAX_MESSAGE ? `${body.slice(0, MAX_MESSAGE)}… (${body.length - MAX_MESSAGE} more characters)` : body, // i18n-ignore: log text
    }
    if (this.entries.length < this.capacity) this.entries.push(entry)
    else {
      this.entries[this.next] = entry
      this.next = (this.next + 1) % this.capacity
    }
  }

  /** Newest matching entries, returned oldest first. */
  query({ since, level = 'debug', filter, limit = 200 }: LogQuery = {}): LogEntry[] {
    const needle = filter?.toLowerCase()
    const out: LogEntry[] = []
    for (let i = this.entries.length - 1; i >= 0 && out.length < limit; i--) {
      const entry = this.entries[(this.next + i) % this.entries.length]!
      if (since !== undefined && entry.ts <= since) continue
      if (SEVERITY[entry.level] < SEVERITY[level]) continue
      if (needle && !entry.message.toLowerCase().includes(needle) && !entry.source.toLowerCase().includes(needle)) continue
      out.push(entry)
    }
    return out.reverse()
  }
}

export const logBuffer = new LogBuffer()

function render(args: unknown[]): string {
  return args
    .map((arg) => (typeof arg === 'string' ? arg : inspect(arg, { depth: 4, breakLength: 120, maxStringLength: 2_000 })))
    .join(' ')
}

const CONSOLE_LEVELS = { debug: 'debug', log: 'info', info: 'info', warn: 'warn', error: 'error' } as const

/**
 * Mirrors main-process console output into `buffer`. Uncaught errors arrive
 * the same way: index.ts logs each one before deciding whether to exit.
 */
export function installLogCapture(buffer = logBuffer, target: Console = console): () => void {
  const originals = Object.keys(CONSOLE_LEVELS).map((name) => {
    const method = name as keyof typeof CONSOLE_LEVELS
    const original = target[method]
    target[method] = (...args: unknown[]) => {
      // Capturing must never turn a log call into a crash.
      try { buffer.push(CONSOLE_LEVELS[method], render(args)) } catch { /* unprintable argument */ }
      original.apply(target, args)
    }
    return [method, original] as const
  })
  return () => { for (const [method, original] of originals) target[method] = original }
}
