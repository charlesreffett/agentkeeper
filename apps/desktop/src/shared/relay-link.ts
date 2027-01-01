/** What a runtime needs to use somebody's relay. The key lets anyone register, so the link is a secret. */
export interface RelayLink {
  domain: string
  port: number
  /** SHA-256 of the relay's own certificate. */
  fingerprint: string
  key: string
}

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const DOMAIN = new RegExp(`^(?:${LABEL}\\.)+${LABEL}$`)

/** A name that can have names below it, so neither an address nor a bare host name. */
export function relayDomain(value: string): string | null {
  const domain = value.trim().toLowerCase().replace(/\.$/, '')
  // Runtimes get a 27-character label in front, and a name ends at 253.
  return DOMAIN.test(domain) && domain.length <= 225 && !/\.\d+$/.test(domain) ? domain : null
}

export function formatRelayLink({ domain, port, fingerprint, key }: RelayLink): string {
  return `agentkeeper://relay?${new URLSearchParams([['v', '1'], ['at', `${domain}:${port}`], ['fp', fingerprint], ['key', key]])}`
}

export function parseRelayLink(value: string): RelayLink | null {
  const link = URL.parse(value.trim())
  if (!link || link.protocol !== 'agentkeeper:' || link.host !== 'relay') return null
  // A repeated field could show one thing here and mean another elsewhere.
  const one = (name: string) => {
    const values = link.searchParams.getAll(name)
    return values.length === 1 ? values[0]! : ''
  }
  const at = /^(.+):(\d{1,5})$/.exec(one('at'))
  const domain = at ? relayDomain(at[1]!) : null
  const port = Number(at?.[2])
  const [fingerprint, key] = [one('fp'), one('key')]
  if (one('v') !== '1' || !domain || port < 1 || port > 65535 || !/^[a-f0-9]{64}$/.test(fingerprint) || !/^[\w-]{43}$/.test(key)) return null
  return { domain, port, fingerprint, key }
}
