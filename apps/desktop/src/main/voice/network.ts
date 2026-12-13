import { secrets } from '../secrets'
import { VoiceError } from './registry'
import type { EngineConfig } from '../../shared/voice'
import { t } from '../translate'
export async function ready(id: string, c: EngineConfig, cloud: boolean) {
  if (cloud) {
    try {
      return (await secrets.has(`voice:${id}`))
        ? { ok: true }
        : { ok: false, reason: t('errors.voice.addApiKey') }
    } catch {
      // A locked credential store makes the engine unavailable. Let the
      // resolver try local speech without forwarding native keychain errors.
      return { ok: false, reason: t('errors.voice.keychainUnavailable') }
    }
  }
  if (!c.endpoint || !/^https?:\/\//i.test(c.endpoint))
    return { ok: false, reason: t('errors.voice.enterServerAddress') }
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
    throw new VoiceError(t('errors.voice.unreachable'))
  })
  if (!response.ok)
    throw new VoiceError(
      [401, 403].includes(response.status)
        ? t('errors.voice.rejectedKey')
        : t('errors.voice.httpStatus', { status: response.status }),
    )
  return response
}
export function deadline(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(90000)])
}
