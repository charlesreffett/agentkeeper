/**
 * A minimal async queue implementing AsyncIterable<T>.
 *
 * Used to feed user messages into the Agent SDK's `query({ prompt })`. The SDK
 * accepts `AsyncIterable<SDKUserMessage>` for streaming input mode; push()
 * hands the message to a waiting consumer once onDequeue settles, otherwise
 * buffers it. close() ends the iteration.
 */
export class AsyncQueue<T> implements AsyncIterable<T> {
  private values: T[] = []
  private waiters: Array<(v: IteratorResult<T, undefined>) => void> = []
  private closed = false

  constructor(private readonly onDequeue?: (value: T) => unknown) {}

  /** Delivery waits for the hook, but a failing hook never loses the message. */
  private async dequeued(value: T): Promise<IteratorResult<T, undefined>> {
    try { await this.onDequeue?.(value) }
    catch (error) { console.warn('[async-queue] dequeue hook failed', error) }
    return { value, done: false }
  }

  get isClosed(): boolean {
    return this.closed
  }

  get pendingCount(): number {
    return this.values.length
  }

  push(value: T): void {
    if (this.closed) return
    const waiter = this.waiters.shift()
    if (waiter) {
      void this.dequeued(value).then(waiter)
    } else {
      this.values.push(value)
    }
  }

  /** Withdraw a buffered value. False when a consumer already took it. */
  remove(match: (value: T) => boolean): boolean {
    const index = this.values.findIndex(match)
    if (index < 0) return false
    this.values.splice(index, 1)
    return true
  }

  /** Swap a buffered value in place, keeping its position. */
  replace(match: (value: T) => boolean, next: T): boolean {
    const index = this.values.findIndex(match)
    if (index < 0) return false
    this.values[index] = next
    return true
  }

  drain(): T[] {
    return this.values.splice(0)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    while (this.waiters.length) {
      const w = this.waiters.shift()!
      w({ value: undefined, done: true })
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T, undefined> {
    const self = this
    return {
      next(): Promise<IteratorResult<T, undefined>> {
        const v = self.values.shift()
        if (v !== undefined) {
          return self.dequeued(v)
        }
        if (self.closed) {
          return Promise.resolve({ value: undefined, done: true })
        }
        return new Promise((resolve) => self.waiters.push(resolve))
      },
      return(): Promise<IteratorResult<T, undefined>> {
        // Ending one iteration (e.g. `for await ... break`) must not close the
        // queue — it is a shared input stream, and the opencode adapter
        // consumes it one message per turn across many for-await loops. Only
        // an explicit close() (session terminate/interrupt) ends iteration.
        return Promise.resolve({ value: undefined, done: true })
      },
    }
  }
}
