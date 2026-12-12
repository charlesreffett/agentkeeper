import { secrets } from '../secrets'
import { VoiceError } from './registry'
import type { EngineConfig } from '../../shared/voice'
export async function ready(id: string, c: EngineConfig, cloud: boolean) {
  if (cloud) {
    try {
      return (await secrets.has(`voice:${id}`))
        ? { ok: true }
        : { ok: false, reason: 'Add an API key in Voice settings' }
    } catch {
      // A locked credential store makes the engine unavailable. Let the
      // resolver try local speech without forwarding native keychain errors.
      return { ok: false, reason: 'Cannot access the voice API key in the system keychain' }
    }
  }
  if (!c.endpoint || !/^https?:\/\//i.test(c.endpoint))
    return { ok: false, reason: 'Enter an HTTP or HTTPS server address' }
  return { ok: true }
}
export async function request(
  id: string,
  url: string,
  body: BodyInit | null,
  signal: AbortSignal,
  contentType?: string,
  auth = 'Bearer',
) {
  let key = await secrets.get(`voice:${id}`)
  // A self-hosted engine's optional credential is valid only at the origin
  // configured when the user saved it, even across profiles and runtime swaps.
  if (key?.startsWith('{')) {
    const saved = JSON.parse(key)
    key = saved.origin === new URL(url).origin ? saved.key : null
  }
  const headers = new Headers()
  if (key) headers.set(auth === 'xi' ? 'xi-api-key' : 'Authorization', auth === 'xi' ? key : auth + ' ' + key)
  if (contentType) headers.set('Content-Type', contentType)
  const response = await fetch(url, {
    body,
    method: body ? 'POST' : 'GET',
    headers,
    signal,
    redirect: 'error',
  }).catch(() => {
    signal.throwIfAborted()
    throw new VoiceError('Cannot reach speech server. Check the address and connection.')
  })
  if (!response.ok)
    throw new VoiceError(
      [401, 403].includes(response.status)
        ? 'Speech server rejected the API key'
        : 'Speech server returned HTTP ' + response.status,
    )
  return response
}
export function deadline(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(90000)])
}
