import { createPrivateKey, generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from 'node:crypto'
import net from 'node:net'

export interface TlsIdentity {
  key: string
  cert: string
}

const VALIDITY_YEARS = 10

// Node can parse certificates but not create them. A self-signed leaf needs
// only a handful of DER structures, so they are encoded here instead of
// shipping an ASN.1 dependency in the code that guards remote access.
function der(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts)
  if (body.length < 0x80) return Buffer.concat([Buffer.from([tag, body.length]), body])
  const size: number[] = []
  for (let n = body.length; n > 0; n >>= 8) size.unshift(n & 0xff)
  return Buffer.concat([Buffer.from([tag, 0x80 | size.length, ...size]), body])
}

const sequence = (...parts: Buffer[]) => der(0x30, ...parts)
const octets = (body: Buffer) => der(0x04, body)
const bits = (body: Buffer) => der(0x03, Buffer.from([0]), body)

function oid(dotted: string): Buffer {
  const [first, second, ...rest] = dotted.split('.').map(Number) as [number, number, ...number[]]
  const bytes = [first * 40 + second]
  for (const arc of rest) {
    const chunk = [arc & 0x7f]
    for (let n = arc >>> 7; n > 0; n >>>= 7) chunk.unshift((n & 0x7f) | 0x80)
    bytes.push(...chunk)
  }
  return der(0x06, Buffer.from(bytes))
}

/** RFC 5280: UTCTime through 2049, GeneralizedTime after. */
function time(date: Date): Buffer {
  const digits = date.toISOString().replace(/[-:T]|\.\d+/g, '')
  return date.getUTCFullYear() < 2050 ? der(0x17, Buffer.from(digits.slice(2))) : der(0x18, Buffer.from(digits))
}

function ipBytes(address: string): Buffer {
  if (net.isIPv4(address)) return Buffer.from(address.split('.').map(Number))
  const [head = '', tail] = address.split('::')
  const groups = (part: string) => (part ? part.split(':') : [])
  const left = groups(head)
  const right = tail === undefined ? [] : groups(tail)
  const all = [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right]
  return Buffer.from(all.flatMap((group) => { const n = parseInt(group, 16); return [n >> 8, n & 0xff] }))
}

/** Creates an ECDSA P-256 identity valid for the given host names and IPs. */
export function createSelfSignedIdentity(hosts: string[], now = new Date()): TlsIdentity {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const algorithm = sequence(oid('1.2.840.10045.4.3.2'))
  const name = sequence(der(0x31, sequence(oid('2.5.4.3'), der(0x0c, Buffer.from('AgentKeeper')))))
  const notAfter = new Date(now)
  notAfter.setUTCFullYear(notAfter.getUTCFullYear() + VALIDITY_YEARS)
  // A leading 0x01 keeps the serial positive and free of redundant zeros.
  const serial = der(0x02, Buffer.concat([Buffer.from([0x01]), randomBytes(15)]))
  const alternativeNames = sequence(...[...new Set(hosts)].map((host) => (
    net.isIP(host) ? der(0x87, ipBytes(host)) : der(0x82, Buffer.from(host, 'ascii'))
  )))
  const extensions = der(0xa3, sequence(
    sequence(oid('2.5.29.19'), der(0x01, Buffer.from([0xff])), octets(sequence())),
    sequence(oid('2.5.29.37'), octets(sequence(oid('1.3.6.1.5.5.7.3.1')))),
    sequence(oid('2.5.29.17'), octets(alternativeNames)),
  ))
  const body = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    serial,
    algorithm,
    name,
    // Backdated an hour so a client whose clock runs slow still accepts it.
    sequence(time(new Date(now.getTime() - 3_600_000)), time(notAfter)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensions,
  )
  const certificate = sequence(body, algorithm, bits(sign('sha256', body, privateKey)))
  const base64 = certificate.toString('base64').match(/.{1,64}/g)!.join('\n')
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert: `-----BEGIN CERTIFICATE-----\n${base64}\n-----END CERTIFICATE-----\n`,
  }
}

/** SHA-256 of the DER certificate as lowercase hex: the value clients pin. */
export function certificateFingerprint(cert: string | Buffer): string {
  return new X509Certificate(cert).fingerprint256.replaceAll(':', '').toLowerCase()
}

export function identityMatches(identity: TlsIdentity): boolean {
  try {
    const key: KeyObject = createPrivateKey(identity.key)
    return new X509Certificate(identity.cert).checkPrivateKey(key)
  } catch {
    return false
  }
}
