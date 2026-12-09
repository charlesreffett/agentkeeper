import { describe, expect, it } from 'vitest'
import { AsyncQueue } from './async-queue'

describe('AsyncQueue dequeue tracking', () => {
  it('reports a buffered value only when a consumer takes it', async () => {
    const dequeued: string[] = []
    const queue = new AsyncQueue<string>((value) => dequeued.push(value))

    queue.push('first')
    queue.push('second')
    expect(dequeued).toEqual([])

    const iterator = queue[Symbol.asyncIterator]()
    expect(await iterator.next()).toEqual({ value: 'first', done: false })
    expect(dequeued).toEqual(['first'])
    expect(await iterator.next()).toEqual({ value: 'second', done: false })
    expect(dequeued).toEqual(['first', 'second'])
  })

  it('reports a value delivered directly to a waiting consumer', async () => {
    const dequeued: string[] = []
    const queue = new AsyncQueue<string>((value) => dequeued.push(value))
    const next = queue[Symbol.asyncIterator]().next()

    queue.push('turn')

    expect(await next).toEqual({ value: 'turn', done: false })
    expect(dequeued).toEqual(['turn'])
  })
})
