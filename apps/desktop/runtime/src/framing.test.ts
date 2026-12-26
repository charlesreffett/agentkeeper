import { describe, expect, it } from 'vitest'
import { decodeFrame, encodeFrame, FrameTooLargeError, LineDecoder } from './framing'

describe('frame codec', () => {
  it('ends every frame with exactly one newline', () => {
    const frame = encodeFrame({ text: 'a\nb' })
    expect(frame.endsWith('\n')).toBe(true)
    expect(frame.slice(0, -1)).not.toContain('\n')
  })

  it('keeps values JSON would lose', () => {
    const at = new Date('2026-01-02T03:04:05.000Z')
    const decoded = decodeFrame(encodeFrame({ at, bytes: new Uint8Array([1, 2, 255]), args: ['a', undefined, null] }).trim()) as {
      at: Date; bytes: Uint8Array; args: unknown[]
    }
    expect(decoded.at).toBeInstanceOf(Date)
    expect(decoded.at.toISOString()).toBe(at.toISOString())
    expect([...decoded.bytes]).toEqual([1, 2, 255])
    expect(decoded.args.length).toBe(3)
    expect(decoded.args[1]).toBeUndefined()
    expect(decoded.args[2]).toBeNull()
  })
})

describe('LineDecoder', () => {
  it('splits several messages in one chunk and joins one message across chunks', () => {
    const decoder = new LineDecoder()
    expect(decoder.push('{"a":1}\n{"b":')).toEqual(['{"a":1}'])
    expect(decoder.push('2}\n')).toEqual(['{"b":2}'])
  })

  it('reassembles a multi-byte character split between chunks', () => {
    const bytes = Buffer.from('{"t":"é✓"}\n')
    const decoder = new LineDecoder()
    expect(decoder.push(bytes.subarray(0, 8))).toEqual([])
    expect(decoder.push(bytes.subarray(8))).toEqual(['{"t":"é✓"}'])
  })

  it('skips blank lines', () => {
    expect(new LineDecoder().push('\n\n{"a":1}\n\n')).toEqual(['{"a":1}'])
  })

  it('refuses a frame over the limit, whether or not it has ended', () => {
    expect(() => new LineDecoder(8).push('0123456789\n')).toThrow(FrameTooLargeError)
    const decoder = new LineDecoder(8)
    decoder.push('01234')
    expect(() => decoder.push('56789')).toThrow(FrameTooLargeError)
  })
})
