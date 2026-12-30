/** Counts attempts per key in fixed windows. Bounded, because anyone can make up keys. */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>()

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
  ) {}

  /** Records an attempt; false once the key has used up its window. */
  take(key: string, now = Date.now()): boolean {
    const current = this.windows.get(key)
    if (current && now - current.start < this.windowMs) return ++current.count <= this.limit
    if (!current && this.windows.size >= this.maxKeys) {
      for (const [other, window] of this.windows) if (now - window.start >= this.windowMs) this.windows.delete(other)
      // Still full of live windows: refuse rather than forget someone's count.
      if (this.windows.size >= this.maxKeys) return false
    }
    this.windows.set(key, { start: now, count: 1 })
    return true
  }

  /** Forgets one attempt that proved legitimate. */
  refund(key: string): void {
    const current = this.windows.get(key)
    if (current && current.count > 0) current.count--
  }
}
