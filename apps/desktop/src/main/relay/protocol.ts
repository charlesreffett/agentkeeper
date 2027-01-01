import { createHash } from 'node:crypto'
import type { Duplex } from 'node:stream'

/**
 * Runtimes hold one TLS connection to the relay open. When somebody connects
 * to a runtime's name, the relay sends it `visit` with a one-time token; the
 * runtime dials back, answers with `accept`, and from then on that connection
 * carries the visitor's bytes, which are TLS between the visitor and the
 * runtime. One JSON object per line.
 */
export const RELAY_PROTOCOL = 1

export type ToRelay =
  | { type: 'register'; protocol: number; key: string; secret: string }
  | { type: 'accept'; token: string }
  | { type: 'pong' }

export type FromRelay =
  | { type: 'registered' }
  | { type: 'refused'; reason: 'key' | 'protocol' | 'full' | 'replaced' }
  | { type: 'visit'; token: string; address: string }
  | { type: 'ping' }

export const PING_MS = 25_000
/** Silence after which either side gives a registration up. */
export const SILENCE_MS = 60_000
const MAX_LINE = 4096

/** A runtime's name on a relay: only whoever knows the secret can answer for it. */
export function relayLabel(secret: string): string {
  // The prefix keeps the label from starting with a digit, which some resolvers dislike.
  let bits = BigInt(`0x${createHash('sha256').update(`agentkeeper-relay\n${secret}`).digest('hex').slice(0, 32)}`) // i18n-ignore: wire protocol
  let label = ''
  for (let i = 0; i < 26; i++) { label = 'abcdefghijklmnopqrstuvwxyz234567'[Number(bits & 31n)] + label; bits >>= 5n }
  return `r${label}`
}

export const writeLine = (stream: Duplex, message: ToRelay | FromRelay): boolean => stream.write(`${JSON.stringify(message)}\n`)

/**
 * Reads messages until `next` returns false, and then leaves everything after
 * that line in the stream for whoever takes it over.
 */
export function readLines(stream: Duplex, next: (message: Record<string, unknown>) => boolean): void {
  let buffered = Buffer.alloc(0)
  const receive = (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk])
    for (let end = buffered.indexOf(10); end !== -1; end = buffered.indexOf(10)) {
      let message: unknown
      try { message = JSON.parse(buffered.subarray(0, end).toString('utf8')) } catch { /* refused below */ }
      buffered = buffered.subarray(end + 1)
      if (typeof message !== 'object' || message === null) { stream.destroy(); return }
      if (!next(message as Record<string, unknown>)) {
        stream.off('data', receive)
        stream.pause()
        if (buffered.length) stream.unshift(buffered)
        return
      }
    }
    if (buffered.length > MAX_LINE) stream.destroy()
  }
  stream.on('data', receive)
  stream.resume()
}

/** Carries bytes both ways until either side is done, letting what was already sent arrive. */
export function splice(a: Duplex, b: Duplex): void {
  for (const [from, to] of [[a, b], [b, a]] as const) {
    from.pipe(to)
    from.once('close', () => {
      to.end()
      setTimeout(() => to.destroy(), 5_000).unref()
    })
  }
}

/**
 * The server name in a TLS ClientHello, read without answering it. `undefined`
 * asks for more bytes; null means there is no name to route by.
 */
export function serverName(data: Buffer): string | null | undefined {
  // The hello can span several records.
  const parts: Buffer[] = []
  let needed = 4
  let have = 0
  for (let at = 0; have < needed;) {
    if (data.length > at && data[at] !== 0x16) return null
    if (data.length < at + 5) return undefined
    const length = data.readUInt16BE(at + 3)
    if (length === 0 || length > 16_384) return null
    const part = data.subarray(at + 5, at + 5 + length)
    parts.push(part)
    have += part.length
    const head = Buffer.concat(parts)
    if (head.length >= 4) {
      if (head[0] !== 1) return null
      needed = 4 + head.readUIntBE(1, 3)
      if (needed > 65_536) return null
    }
    if (have >= needed) break
    if (part.length < length) return undefined
    at += 5 + length
  }
  const hello = Buffer.concat(parts).subarray(4, needed)
  try {
    let at = 34
    at += 1 + hello.readUInt8(at)
    at += 2 + hello.readUInt16BE(at)
    at += 1 + hello.readUInt8(at)
    const end = at + 2 + hello.readUInt16BE(at)
    for (at += 2; at + 4 <= end;) {
      const type = hello.readUInt16BE(at)
      const length = hello.readUInt16BE(at + 2)
      if (type === 0) {
        if (hello.readUInt8(at + 6) !== 0) return null
        const size = hello.readUInt16BE(at + 7)
        return size > 0 && size <= length - 5 ? hello.toString('latin1', at + 9, at + 9 + size).toLowerCase() : null
      }
      at += 4 + length
    }
  } catch { /* malformed */ }
  return null
}
