// One JSON-RPC message per line. Session events can carry base64 images, so
// the limit is generous; it exists so a broken peer cannot grow the buffer
// without bound.
export const MAX_FRAME_BYTES = 64 * 1024 * 1024

export class FrameTooLargeError extends Error {
  override name = 'FrameTooLargeError'
}

const TAG = '$ak'

// JSON-RPC requires a result member; this one decodes back to undefined so
// `null` and `undefined` returns stay distinct.
export const UNDEFINED_RESULT = Object.freeze({ [TAG]: 'undefined' })

// JSON drops what Electron's structured clone kept: Dates, byte arrays, and
// undefined holes in argument lists. Tag them so handlers see the same values
// they saw over IPC.
function replacer(this: unknown, key: string, value: unknown): unknown {
  const raw = (this as Record<string, unknown>)[key]
  if (raw instanceof Date) return { [TAG]: 'date', v: raw.toISOString() }
  if (raw instanceof Uint8Array) return { [TAG]: 'bytes', v: Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('base64') }
  if (raw === undefined && Array.isArray(this)) return { [TAG]: 'undefined' }
  return value
}

function reviver(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object' || !(TAG in value)) return value
  const tagged = value as { [TAG]: string; v?: string }
  if (tagged[TAG] === 'date' && typeof tagged.v === 'string') return new Date(tagged.v)
  if (tagged[TAG] === 'bytes' && typeof tagged.v === 'string') return new Uint8Array(Buffer.from(tagged.v, 'base64'))
  if (tagged[TAG] === 'undefined') return undefined
  return value
}

export function encodeFrame(message: unknown): string {
  return `${JSON.stringify(message, replacer)}\n`
}

export function decodeFrame(line: string): unknown {
  return JSON.parse(line, reviver)
}

export class LineDecoder {
  private pending: Buffer[] = []
  private pendingBytes = 0

  constructor(private readonly maxBytes = MAX_FRAME_BYTES) {}

  push(chunk: Buffer | string): string[] {
    let data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    const lines: string[] = []
    for (let newline = data.indexOf(0x0a); newline !== -1; newline = data.indexOf(0x0a)) {
      const head = data.subarray(0, newline)
      if (this.pendingBytes + head.length > this.maxBytes) throw new FrameTooLargeError(`Frame exceeds ${this.maxBytes} bytes`)
      const line = this.pending.length ? Buffer.concat([...this.pending, head]).toString('utf8') : head.toString('utf8')
      this.pending = []
      this.pendingBytes = 0
      if (line.trim()) lines.push(line)
      data = data.subarray(newline + 1)
    }
    if (data.length) {
      if (this.pendingBytes + data.length > this.maxBytes) throw new FrameTooLargeError(`Frame exceeds ${this.maxBytes} bytes`)
      this.pending.push(Buffer.from(data))
      this.pendingBytes += data.length
    }
    return lines
  }
}
