export const REDACTED = '[redacted]'

const SENSITIVE_KEY = /(^|[_\-.])(authorization|cookie|password|passwd|passphrase|secret|secrets|token|credential|credentials|api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key|client[_-]?secret|auth[_-]?token|access[_-]?token|refresh[_-]?token|bearer[_-]?token|secret[_-]?hash|signing[_-]?key)$/i
// Records whose values are opaque user configuration: any entry may be a key.
const OPAQUE_MAP_KEY = /^(env|environment|headers|http_headers|httpHeaders)$/

// Every repetition that can start at any character is bounded: these run on all
// log output, and an open-ended prefix is quadratic on long unbroken text.
const PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
  [/\bakr_[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\bakp_[A-Za-z0-9_.-]{16,}/g, REDACTED],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,})/g, REDACTED],
  [/\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, REDACTED],
  [/\bAIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  [/\bATATT[A-Za-z0-9_=-]{20,}/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, REDACTED],
  // scheme://user:password@host
  [/([a-z][a-z0-9+.-]{0,20}:\/\/[^\s/:@]{0,200}:)[^\s/@]+@/gi, `$1${REDACTED}@`],
  // NAME_TOKEN=value, "apiKey": "value", password: value
  [/(["']?[A-Za-z0-9_.-]{0,40}(?:password|passwd|passphrase|secret|api[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?token|access[_-]?token|refresh[_-]?token|[_-]token)["']?\s{0,4}[:=]\s{0,4})(?:"[^"\n]{4,}"|'[^'\n]{4,}'|[^\s"',;}{[\]]{6,})/gi, `$1${REDACTED}`],
]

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
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement)
  return out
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
