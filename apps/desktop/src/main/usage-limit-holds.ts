import type { UsageLimitHold } from '../shared/ipc-contract'

// Reset times are minute-rounded in CLI messages and the provider may lag the
// advertised instant slightly; retrying right on the boundary just re-hits it.
export const RESET_GRACE_MS = 60_000
// Without a known reset, auto-continue probes. A rejected probe costs nothing.
export const UNKNOWN_RESET_RETRY_MS = 15 * 60_000
// Compared against the wall clock on every tick rather than one long
// setTimeout: timers do not advance while the machine sleeps, so a laptop
// closed overnight would otherwise resume hours late.
const TICK_MS = 15_000

interface Entry<P> {
  info: UsageLimitHold
  payload: P
}

export interface UsageLimitHoldDeps<P> {
  resume: (agentLocalId: string, payload: P) => Promise<void>
  publish: (ids: { sessionId: string; agentLocalId: string }, hold: UsageLimitHold | null) => void
  now?: () => number
}

export class UsageLimitHolds<P> {
  private readonly holds = new Map<string, Entry<P>>()
  /** Agents whose auto-continue retry is in flight; a retry that hits the
   *  limit again keeps auto-continue on instead of asking the user twice. */
  private readonly carryAutoContinue = new Set<string>()
  private timer: NodeJS.Timeout | null = null
  private readonly now: () => number

  constructor(private readonly deps: UsageLimitHoldDeps<P>) {
    this.now = deps.now ?? Date.now
  }

  hold(args: {
    sessionId: string
    agentLocalId: string
    resetsAt: number | null
    windowLabel: string | null
    payload: P
  }): UsageLimitHold {
    const autoContinue = this.carryAutoContinue.has(args.agentLocalId)
    this.carryAutoContinue.delete(args.agentLocalId)
    const info: UsageLimitHold = {
      sessionId: args.sessionId,
      agentLocalId: args.agentLocalId,
      resetsAt: args.resetsAt,
      windowLabel: args.windowLabel,
      autoContinue,
      nextAttemptAt: null,
    }
    info.nextAttemptAt = autoContinue ? this.nextAttempt(info) : null
    this.holds.set(args.agentLocalId, { info, payload: args.payload })
    this.deps.publish(args, { ...info })
    this.syncTimer()
    return { ...info }
  }

  get(agentLocalId: string): UsageLimitHold | null {
    const entry = this.holds.get(agentLocalId)
    return entry ? { ...entry.info } : null
  }

  list(): UsageLimitHold[] {
    return [...this.holds.values()].map((e) => ({ ...e.info }))
  }

  setAutoContinue(agentLocalId: string, enabled: boolean): UsageLimitHold | null {
    const entry = this.holds.get(agentLocalId)
    if (!entry) return null
    entry.info.autoContinue = enabled
    entry.info.nextAttemptAt = enabled ? this.nextAttempt(entry.info) : null
    this.deps.publish(entry.info, { ...entry.info })
    this.syncTimer()
    return { ...entry.info }
  }

  /** Continue a held agent immediately, e.g. after the user bought extra usage. */
  async continueNow(agentLocalId: string): Promise<void> {
    const entry = this.take(agentLocalId)
    if (!entry) throw new Error(`No usage-limit hold for agent ${agentLocalId}`)
    await this.deps.resume(agentLocalId, entry.payload)
  }

  /** Drop holds the user superseded — a manual message, interrupt, or delete.
   *  Matches either id so a whole agency session can be released at once. */
  release(id: string): void {
    for (const [agentLocalId, entry] of this.holds) {
      if (agentLocalId === id || entry.info.sessionId === id) this.take(agentLocalId)
    }
    this.carryAutoContinue.delete(id)
  }

  /** A turn finished normally, so a later limit hit should ask again. */
  settled(agentLocalId: string): void {
    this.carryAutoContinue.delete(agentLocalId)
  }

  tick(): void {
    const now = this.now()
    for (const [agentLocalId, entry] of [...this.holds]) {
      const due = entry.info.nextAttemptAt
      if (!entry.info.autoContinue || due === null || due > now) continue
      this.take(agentLocalId)
      this.carryAutoContinue.add(agentLocalId)
      void this.deps.resume(agentLocalId, entry.payload).catch((err: unknown) => {
        this.carryAutoContinue.delete(agentLocalId)
        console.error(`[usage-limit] auto-continue failed for ${agentLocalId}:`, err)
      })
    }
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private take(agentLocalId: string): Entry<P> | undefined {
    const entry = this.holds.get(agentLocalId)
    if (!entry) return undefined
    this.holds.delete(agentLocalId)
    this.deps.publish(entry.info, null)
    this.syncTimer()
    return entry
  }

  private nextAttempt(info: UsageLimitHold): number {
    const now = this.now()
    if (info.resetsAt !== null) return Math.max(info.resetsAt + RESET_GRACE_MS, now)
    return now + UNKNOWN_RESET_RETRY_MS
  }

  private syncTimer(): void {
    const needed = [...this.holds.values()].some((e) => e.info.autoContinue)
    if (needed && !this.timer) {
      this.timer = setInterval(() => this.tick(), TICK_MS)
      this.timer.unref?.()
    } else if (!needed && this.timer) {
      this.dispose()
    }
  }
}
