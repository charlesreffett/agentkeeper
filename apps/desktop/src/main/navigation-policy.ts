import net from 'node:net'
import type { LinkCategory, LinkRules, LinkTarget } from '../shared/browser'

const MAX_EXTERNAL_URL_LENGTH = 2_048

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split('.').map(Number)
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false
  }
  const a = parts[0]!
  const b = parts[1]!
  return a === 0
    || a === 10
    || a === 127
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || a >= 224
}

/** Lowercases, and unwraps `[::ffff:7f00:1]`, which connects to the IPv4 address inside it. */
function normalizeHost(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  const mapped = /^\[?::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]?$/.exec(host)
  if (!mapped) return host
  const [high, low] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)]
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

export function isPrivateHostname(hostname: string): boolean {
  const normalized = normalizeHost(hostname)
  if (!normalized.includes('.') || normalized === 'localhost' || normalized.endsWith('.localhost')
    || normalized.endsWith('.local') || normalized.endsWith('.lan')
    || normalized.endsWith('.internal') || normalized.endsWith('.home.arpa')) return true
  if (net.isIPv4(normalized)) return isPrivateIpv4(normalized)
  const compact = normalized.replace(/^\[|\]$/g, '')
  if (net.isIPv6(compact)) {
    return compact === '::' || compact === '::1' || compact.startsWith('fc')
      || compact.startsWith('fd') || compact.startsWith('fe8') || compact.startsWith('fe9')
      || compact.startsWith('fea') || compact.startsWith('feb')
  }
  return false
}

/**
 * Only browser-safe URLs may cross from renderer content to the operating
 * system. Local-network targets are intentionally excluded: opening one can
 * turn a seemingly harmless link into a state-changing request to a local
 * service.
 */
export function normalizeExternalUrl(value: string, options: { allowLocal?: boolean } = {}): string | null {
  if (value.length === 0 || value.length > MAX_EXTERNAL_URL_LENGTH || /[\u0000-\u001f\u007f]/.test(value)) {
    return null
  }
  try {
    const target = new URL(value)
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return null
    if (target.username || target.password || !target.hostname) return null
    // Set only for a URL the user chose to open; the confirmation still shows it.
    if (!options.allowLocal && isPrivateHostname(target.hostname)) return null
    return target.href
  } catch {
    return null
  }
}

/** Allow only the exact document the BrowserWindow was created to display. */
export function isTrustedRendererNavigation(candidateValue: string, rendererEntryValue: string): boolean {
  try {
    const candidate = new URL(candidateValue)
    const rendererEntry = new URL(rendererEntryValue)
    return candidate.protocol === rendererEntry.protocol
      && candidate.origin === rendererEntry.origin
      && candidate.pathname === rendererEntry.pathname
      && candidate.search === rendererEntry.search
  } catch {
    return false
  }
}

const LOOPBACK = /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|\[::1?\]|0\.0\.0\.0)$/

/** Compares loopback names as equal: `localhost:5173` and `127.0.0.1:5173` reach the same server. */
function hostKey(url: URL): string {
  const host = normalizeHost(url.hostname)
  const port = url.port || (url.protocol === 'https:' || url.protocol === 'wss:' ? '443' : '80')
  return `${LOOPBACK.test(host) ? 'loopback' : host}:${port}`
}

const blockedHosts = new Set<string>()

/** Hosts no browser tab may reach: the dev renderer and the dev debugging port. */
export function blockBrowserHost(url: string): void {
  try {
    const parsed = new URL(url)
    if (parsed.hostname) blockedHosts.add(hostKey(parsed))
  } catch { /* a packaged renderer has no host to block */ }
}

// In a remote runtime's tab, loopback is another machine: the gateway never
// dials this one, so this computer's dev ports are not reachable to begin with.
function isBlockedHost(url: URL, remote = false): boolean {
  return !remote && blockedHosts.has(hostKey(url))
}

/** Documents a browser tab or one of its frames may show. */
export function isAllowedBrowserNavigation(value: string, options: { frame?: boolean; remote?: boolean } = {}): boolean {
  if (value === 'about:blank') return true
  if (options.frame && (value === 'about:srcdoc' || /^(data|blob):/i.test(value))) return true
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    return !url.username && !url.password && !!url.hostname && !isBlockedHost(url, options.remote)
  } catch {
    return false
  }
}

/** Every network request in a browser partition, as a second line behind the navigation events. */
export function isAllowedBrowserRequest(value: string, options: { remote?: boolean } = {}): boolean {
  try {
    const url = new URL(value)
    if (['data:', 'blob:', 'about:'].includes(url.protocol)) return true
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) return false
    return !isBlockedHost(url, options.remote)
  } catch {
    return false
  }
}

/** Turns address-bar text into a URL the policy allows, or null. */
export function resolveAddress(input: string, options: { remote?: boolean } = {}): string | null {
  const text = input.trim()
  if (!text || text.length > MAX_EXTERNAL_URL_LENGTH || /[\s\u0000-\u001f\u007f]/.test(text)) return null
  if (text === 'about:blank') return text
  // `localhost:3000` parses as a URL with the scheme `localhost:`.
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text)
  if (!hasScheme && /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) return null
  try {
    const guess = hasScheme ? text : `https://${text}`
    const parsed = new URL(guess)
    const url = !hasScheme && isPrivateHostname(parsed.hostname) ? new URL(`http://${text}`) : parsed
    return isAllowedBrowserNavigation(url.href, options) ? url.href : null
  } catch {
    return null
  }
}

// ─── Link routing ───────────────────────────────────────────────────────────

const DOCS_HOST = /^(docs?|developers?|devdocs|api|learn|wiki)\.|\.readthedocs\.io$|(^|\.)(github\.com|gitlab\.com|github\.io|developer\.mozilla\.org|npmjs\.com|stackoverflow\.com)$/

export function classifyLink(value: string, devServerUrls: readonly string[] = []): LinkCategory {
  const url = new URL(value)
  const key = hostKey(url)
  if (devServerUrls.some((dev) => { try { return hostKey(new URL(dev)) === key } catch { return false } })) return 'devAction'
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (isPrivateHostname(host)) return 'local'
  return DOCS_HOST.test(host) || /^\/docs?(\/|$)/.test(url.pathname) ? 'docs' : 'other'
}

export interface RouteLinkOptions {
  rules: LinkRules
  devServerUrls?: readonly string[]
  invert?: boolean
  inAppAvailable?: boolean
  /** False when no user click is known to be behind the request. */
  trusted?: boolean
  /** The link comes from a runtime on another machine. */
  remote?: boolean
}

export function routeLink(value: string, options: RouteLinkOptions): LinkTarget {
  const category = classifyLink(value, options.devServerUrls)
  let target = options.rules[category]
  // The modifier picks the other destination; for `ask` it skips the question.
  if (options.invert) target = target === 'in-app' ? 'external' : 'in-app'
  // Plugins have no network access. Opening a URL unasked would let one send
  // data out in the address, or reach local services.
  if (options.trusted === false && target === 'in-app') target = 'ask'
  if (options.inAppAvailable === false || !isAllowedBrowserNavigation(value, { remote: options.remote })) return 'external'
  return target
}
