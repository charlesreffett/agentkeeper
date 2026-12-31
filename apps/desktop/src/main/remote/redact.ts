import { maskCredentials, REDACTED } from '../../shared/redact-text'
export { REDACTED }
const SENSITIVE_KEY = /(^|[_\-.])(authorization|cookie|password|passwd|passphrase|secret|secrets|token|credential|credentials|api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key|client[_-]?secret|auth[_-]?token|access[_-]?token|refresh[_-]?token|bearer[_-]?token|secret[_-]?hash|signing[_-]?key)$/i
// Records whose values are opaque user configuration: any entry may be a key.
const OPAQUE_MAP_KEY = /^(env|environment|headers|http_headers|httpHeaders)$/

const known = new Set<string>()

/** Masks an exact value wherever it appears, whatever it looks like. */
export function registerSecret(value: string | null | undefined): void {
  if (value && value.length >= 8) known.add(value)
}

/** camelCase keys are compared in snake_case so `apiKey` and `api_key` agree. */
function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key.replace(/([a-z0-9])([A-Z])/g, '$1_$2'))
}

export function redactText(text: string): string {
  let out = text
  for (const secret of known) if (out.includes(secret)) out = out.replaceAll(secret, REDACTED)
  return maskCredentials(out)
}

/** Structural copy with sensitive fields masked and every string scrubbed. */
export function redactValue(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value)
  if (Array.isArray(value)) return value.map(redactValue)
  if (value === null || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    const empty = item === null || item === undefined || item === '' || typeof item === 'boolean'
    if (isSensitiveKey(key) && !empty) out[key] = REDACTED
    else if (OPAQUE_MAP_KEY.test(key) && item && typeof item === 'object' && !Array.isArray(item)) {
      out[key] = Object.fromEntries(Object.keys(item).map((name) => [name, REDACTED]))
    } else out[key] = redactValue(item)
  }
  return out
}
