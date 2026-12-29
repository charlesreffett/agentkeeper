import { processAlive } from './lock'

export interface DesktopLifetimeParams {
  /** Stay up when the desktop is gone. */
  keepRunning: boolean
  /** Block idle sleep while work runs; absent from an older desktop. */
  keepAwake?: boolean
  /** The desktop's process, to tell one that died from one that reconnects. */
  pid: number
}

/** `unavailable`: wanted, but this runtime cannot do it. */
export type KeepAwakeState = 'off' | 'on' | 'unavailable'

export interface DesktopLifetimeResult {
  /** False for a runtime no desktop started; it decides for itself when to stop. */
  managed: boolean
  keepRunning: boolean
  /** Absent from an older runtime. */
  keepAwake?: KeepAwakeState
  startedAt: number
}

export interface DesktopLeaseOptions {
  keepRunning: boolean
  /** The desktop is gone and the runtime was not asked to outlive it. */
  onExpired: () => void
  alive?: (pid: number) => boolean
  pollMs?: number
  /** Longest wait for a desktop whose process still exists to connect again. */
  reconnectMs?: number
}

/**
 * Decides when a runtime that a desktop started stops with it. The desktop
 * that started it is watched through a pipe (`parentGone`); one that attached
 * later has no pipe, so its connection and its pid stand in for one.
 */
export class DesktopLease {
  private keep: boolean
  private parentAlive = true
  private holder: { connection: unknown; pid: number } | null = null
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly options: DesktopLeaseOptions) {
    this.keep = options.keepRunning
  }

  get keepRunning(): boolean {
    return this.keep
  }

  renew(connection: unknown, { keepRunning, pid }: DesktopLifetimeParams): void {
    this.stopWatching()
    this.keep = keepRunning
    this.holder = { connection, pid }
  }

  parentGone(): void {
    if (!this.parentAlive) return
    this.parentAlive = false
    if (!this.keep) this.expire()
  }

  connectionClosed(connection: unknown): void {
    const { holder } = this
    if (!holder || holder.connection !== connection || this.keep || this.parentAlive) return
    const { alive = processAlive, pollMs = 500, reconnectMs = 60_000 } = this.options
    const deadline = Date.now() + reconnectMs
    this.stopWatching()
    this.timer = setInterval(() => {
      if (!alive(holder.pid) || Date.now() >= deadline) this.expire()
    }, pollMs)
  }

  private expire(): void {
    this.stopWatching()
    this.options.onExpired()
  }

  private stopWatching(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
