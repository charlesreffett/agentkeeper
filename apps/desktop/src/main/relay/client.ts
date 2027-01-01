import tls from 'node:tls'
import type { Duplex } from 'node:stream'
import type { RelayLink } from '../../shared/relay-link'
import { certificateFingerprint } from '../remote/certificate'
import { readLines, RELAY_PROTOCOL, SILENCE_MS, writeLine, type FromRelay } from './protocol'

export type RelayFailure = 'certificate' | Extract<FromRelay, { type: 'refused' }>['reason'] | 'unreachable'

export interface RelayClientOptions {
  link: RelayLink
  secret: string
  /** Somebody connected; `address` is the relay's word for who. */
  onVisitor: (stream: Duplex, address: string) => void
  onState: (state: 'connecting' | 'connected', failure: { kind: RelayFailure; message: string } | null) => void
  backoff?: { initialMs: number; maxMs: number }
}

const DIAL_MS = 10_000
const MAX_VISITORS = 256

/** Keeps a runtime reachable through a relay for as long as it runs. */
export class RelayClient {
  private stopped = false
  private delay: number
  private retry: ReturnType<typeof setTimeout> | undefined
  private readonly streams = new Set<Duplex>()

  constructor(private readonly options: RelayClientOptions) {
    this.delay = this.initialDelay
    void this.register()
  }

  private get initialDelay(): number { return this.options.backoff?.initialMs ?? 1_000 }

  stop(): void {
    this.stopped = true
    clearTimeout(this.retry)
    for (const stream of this.streams) stream.destroy()
  }

  /** A connection to the relay itself, which is checked before anything is sent. */
  private dial(): Promise<tls.TLSSocket> {
    const { domain, port, fingerprint } = this.options.link
    return new Promise((resolve, reject) => {
      // The link names the exact certificate, so no authority has a say in it.
      const socket = tls.connect({ host: domain, port, servername: domain, rejectUnauthorized: false, minVersion: 'TLSv1.3' }) // i18n-ignore: protocol
      const fail = (kind: RelayFailure, message: string) => {
        socket.destroy()
        reject(Object.assign(new Error(message), { kind }))
      }
      const timer = setTimeout(() => fail('unreachable', 'timed out'), DIAL_MS) // i18n-ignore: diagnosis
      this.streams.add(socket)
      socket.setNoDelay(true)
      socket.setKeepAlive(true, 30_000)
      socket.once('close', () => { clearTimeout(timer); this.streams.delete(socket); fail('unreachable', 'connection closed') }) // i18n-ignore: diagnosis
      socket.on('error', (error) => fail('unreachable', error.message || (error as NodeJS.ErrnoException).code || 'connection failed')) // i18n-ignore: diagnosis
      socket.once('secureConnect', () => {
        clearTimeout(timer)
        const served = socket.getPeerX509Certificate()
        if (!served || certificateFingerprint(served.raw) !== fingerprint) fail('certificate', 'certificate mismatch') // i18n-ignore: diagnosis
        else resolve(socket)
      })
    })
  }

  private async register(): Promise<void> {
    if (this.stopped) return
    this.options.onState('connecting', null)
    let failure: { kind: RelayFailure; message: string } = { kind: 'unreachable', message: 'connection closed' } // i18n-ignore: diagnosis
    try {
      const socket = await this.dial()
      const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()))
      let watchdog = setTimeout(() => socket.destroy(), SILENCE_MS)
      readLines(socket, (message) => {
        clearTimeout(watchdog)
        watchdog = setTimeout(() => socket.destroy(), SILENCE_MS)
        if (message.type === 'registered') {
          this.delay = this.initialDelay
          this.options.onState('connected', null)
        } else if (message.type === 'refused') {
          const kind = (['key', 'protocol', 'full', 'replaced'] as const).find((reason) => reason === message.reason)
          failure = { kind: kind ?? 'unreachable', message: String(message.reason).slice(0, 80) }
          // Asking again soon would not change the answer, and two copies of one runtime would keep replacing each other.
          this.delay = this.options.backoff?.maxMs ?? 60_000
          socket.destroy()
        } else if (message.type === 'ping') writeLine(socket, { type: 'pong' })
        else if (message.type === 'visit' && typeof message.token === 'string') void this.answer(message.token, String(message.address).slice(0, 64))
        return true
      })
      writeLine(socket, { type: 'register', protocol: RELAY_PROTOCOL, key: this.options.link.key, secret: this.options.secret })
      await closed
      clearTimeout(watchdog)
    } catch (error) {
      failure = { kind: (error as { kind?: RelayFailure }).kind ?? 'unreachable', message: (error as Error).message }
    }
    if (this.stopped) return
    this.options.onState('connecting', failure)
    // Spread out, so that a restarted relay does not get every runtime at once.
    this.retry = setTimeout(() => void this.register(), this.delay * (0.5 + Math.random()))
    this.delay = Math.min(this.delay * 2, this.options.backoff?.maxMs ?? 60_000)
  }

  private async answer(token: string, address: string): Promise<void> {
    if (this.streams.size > MAX_VISITORS) return
    // A visitor that cannot be answered is dropped by the relay after a moment.
    const socket = await this.dial().catch(() => null)
    if (!socket || this.stopped) { socket?.destroy(); return }
    writeLine(socket, { type: 'accept', token })
    this.options.onVisitor(socket, address)
  }
}
