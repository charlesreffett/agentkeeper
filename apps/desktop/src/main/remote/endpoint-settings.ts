import type { RemoteClient, RemoteEndpointSettings, RemoteTls } from '../../shared/ipc-contract'

// The phone needs the LAN, so that is its default; everything else starts on
// loopback. Kept free of Electron because settings.ts runs it on every read.
export const DEFAULT_ENDPOINTS: Record<RemoteClient, RemoteEndpointSettings> = {
  mobile: { enabled: false, port: 57372, mode: 'lan', lanAddress: '', tls: { kind: 'none' }, trustedProxies: [], allowedHosts: [] },
  mcp: { enabled: false, port: 57373, mode: 'loopback', lanAddress: '', tls: { kind: 'none' }, trustedProxies: [], allowedHosts: [] },
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((v): v is string => typeof v === 'string').map((v) => v.trim().toLowerCase()).filter(Boolean))]
}

function tls(value: unknown): RemoteTls {
  const v = (value ?? {}) as { kind?: unknown; certPath?: unknown; keyPath?: unknown }
  if (v.kind === 'self-signed') return { kind: 'self-signed' }
  if (v.kind === 'user') {
    return {
      kind: 'user',
      certPath: typeof v.certPath === 'string' ? v.certPath.trim() : '',
      keyPath: typeof v.keyPath === 'string' ? v.keyPath.trim() : '',
    }
  }
  return { kind: 'none' }
}

/** Repairs missing or malformed fields, including settings saved before them. */
export function normalizeRemoteEndpoint(client: RemoteClient, value: unknown): RemoteEndpointSettings {
  const defaults = DEFAULT_ENDPOINTS[client]
  const v = (value ?? {}) as Partial<Record<keyof RemoteEndpointSettings, unknown>>
  return {
    enabled: v.enabled === true,
    port: Number.isInteger(v.port) && (v.port as number) >= 1 && (v.port as number) <= 65535 ? v.port as number : defaults.port,
    mode: v.mode === 'loopback' || v.mode === 'lan' || v.mode === 'proxy' ? v.mode : defaults.mode,
    lanAddress: typeof v.lanAddress === 'string' ? v.lanAddress.trim() : '',
    tls: tls(v.tls),
    trustedProxies: strings(v.trustedProxies),
    allowedHosts: strings(v.allowedHosts),
  }
}

/** Settings as they are served: without permission for plain HTTP, `none` becomes the self-signed certificate. */
export function effectiveEndpoint(settings: RemoteEndpointSettings, plainHttpAllowed: boolean): RemoteEndpointSettings {
  return settings.tls.kind === 'none' && !plainHttpAllowed ? { ...settings, tls: { kind: 'self-signed' } } : settings
}
