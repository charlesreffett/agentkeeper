export interface DesktopLink {
  identity: string
  urls: string[]
  /** The certificate to accept, or null to trust the system's authorities. */
  pin: string | null
  codeId: string
  secret: string
  scopes: string
}

const ADMIN = 'read,control,admin'
const COMPUTER = `${ADMIN},owner` // i18n-ignore: wire protocol

/** A one-time pairing link this desktop can use, or null. */
export function parseDesktopLink(value: string): DesktopLink | null {
  const link = URL.parse(value.trim())
  if (!link || link.protocol !== 'agentkeeper:' || link.host !== 'pair') return null
  // A repeated field could show one thing here and mean another elsewhere.
  const one = (name: string) => {
    const values = link.searchParams.getAll(name)
    return values.length === 1 ? values[0]! : ''
  }
  const [tls, fingerprint, scopes, identity] = [one('tls'), one('fp'), one('scopes'), one('as')]
  const code = /^akp_([\w-]{12})\.([\w-]{43})$/.exec(one('code'))
  if (!code || !identity || one('v') !== '2' || !['system', 'pinned'].includes(tls) || !/^[a-f0-9]{64}$/.test(fingerprint)
    || ![ADMIN, COMPUTER].includes(scopes) || one('access') !== 'full') return null
  const urls = link.searchParams.getAll('url').map((raw) => {
    const url = URL.parse(raw)
    return url && url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash ? url.origin : null
  })
  if (!urls.length || urls.includes(null)) return null
  return { identity, urls: urls as string[], pin: tls === 'pinned' ? fingerprint : null, codeId: code[1]!, secret: code[2]!, scopes }
}

/** Whether the link gives what SSH gives, rather than an admin phone's share of it. */
export function isComputerLink({ scopes }: DesktopLink): boolean {
  return scopes === COMPUTER
}
