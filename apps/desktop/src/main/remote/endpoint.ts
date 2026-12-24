import type { RemoteClient, RemoteEndpointSettings, RemoteEndpointStatus } from '../../shared/ipc-contract'
import { createListener, type Listener, type ListenerHandlers, type ListenerOptions } from './listener'
import { getTlsIdentity } from './tls-identity'
import { remoteTokens } from './tokens-client'

const OFF: RemoteEndpointStatus = {
  state: 'off', error: null, urls: [], fingerprint: null, selfSigned: false, insecure: false,
}

export interface EndpointDefinition {
  client: RemoteClient
  handlers: ListenerHandlers
  /** Appended to advertised URLs. */
  path?: string
  listenerOptions?: Partial<ListenerOptions>
  /** Drops protocol state (sockets, sessions) when the listener goes away. */
  onStop?: () => void | Promise<void>
}

/** Keeps one endpoint's listener in step with its settings and tokens. */
export class RemoteEndpoint {
  private listener: Listener | null = null
  private appliedKey: string | null = null
  private current: RemoteEndpointStatus = OFF
  private work: Promise<void> = Promise.resolve()

  constructor(private readonly definition: EndpointDefinition) {}

  get status(): RemoteEndpointStatus {
    return this.current
  }

  /**
   * Safe to call after any settings or token change: the listener restarts only
   * when something it depends on differs. Calls run in order, so a restart
   * never races the port it is releasing.
   */
  sync(settings: RemoteEndpointSettings | undefined, options: { force?: boolean } = {}): Promise<void> {
    this.work = this.work.then(() => this.apply(settings, options.force === true)).catch((error) => {
      console.error(`[remote] ${this.definition.client} endpoint failed:`, error)
    })
    return this.work
  }

  stop(): Promise<void> {
    return this.sync(undefined)
  }

  private async apply(settings: RemoteEndpointSettings | undefined, force: boolean): Promise<void> {
    // With no token nothing could authenticate, so the port stays closed.
    const usable = !!settings?.enabled && await remoteTokens.hasUsableToken(this.definition.client)
    const key = usable ? JSON.stringify(settings) : null
    if (!force && key !== null && key === this.appliedKey && this.current.state === 'running') return

    if (this.listener) {
      await this.definition.onStop?.()
      await this.listener.close()
      this.listener = null
    }
    this.appliedKey = key
    if (!settings?.enabled) { this.current = OFF; return }
    if (!usable) { this.current = { ...OFF, state: 'needs-token' }; return }

    this.current = { ...OFF, state: 'starting' }
    const { client, handlers, path = '', listenerOptions } = this.definition
    try {
      this.listener = await createListener({
        mode: settings.mode,
        port: settings.port,
        lanAddress: settings.lanAddress,
        tls: settings.tls,
        trustedProxies: settings.trustedProxies,
        allowedHosts: settings.allowedHosts,
        selfSignedIdentity: getTlsIdentity,
        ...listenerOptions,
      }, handlers)
      const insecure = settings.mode === 'lan' && settings.tls.kind === 'none'
      this.current = {
        state: 'running',
        error: null,
        urls: this.listener.urls.map((url) => url + path),
        fingerprint: this.listener.fingerprint,
        selfSigned: settings.tls.kind === 'self-signed',
        insecure,
      }
      console.log(`[remote] ${client} endpoint listening on port ${this.listener.port} (${settings.mode}, tls=${settings.tls.kind})`)
      if (insecure) console.warn(`[remote] ${client} endpoint sends its token and session content unencrypted over the local network`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[remote] ${client} endpoint could not start: ${message}`)
      this.current = { ...OFF, state: 'error', error: message }
    }
  }
}
