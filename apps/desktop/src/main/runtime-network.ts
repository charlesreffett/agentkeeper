import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import os from 'node:os'
import { Duplex } from 'node:stream'
import type { TLSSocket } from 'node:tls'
import { RpcPeer, RpcError, RuntimePermanentError, type DialedRuntime } from '@agentkeeper/runtime'
import { WebSocket } from 'ws'
import { authText, DEVICE_PROTOCOL, isNonce, newDeviceNonce, pairProof, pairText, secretKey } from './remote/device-protocol'
import type { DesktopLink } from '../shared/desktop-link'
import { isRuntimeInstanceId } from './runtime/instance-id'

export interface NetworkCredential {
  urls: string[]
  pin: string | null
  deviceId: string
  key: string
  instanceId: string
}
interface Welcome {
  device: { id: string; scopes: string[]; maxAccess: string }
  runtime: { instanceId?: string; identity: string; profile: string }
}
const INVALID_LINK = 'Use a current HTTPS pairing link for another computer.' // i18n-ignore: pairing diagnosis

async function open(url: string, pin: string | null) {
  const ws = new WebSocket(url.replace(/^https:/, 'wss:') + '/device', {
    rejectUnauthorized: pin === null, handshakeTimeout: 8000, maxPayload: 64 * 1024 * 1024,
  })
  const peer = new RpcPeer(frame => ws.send(frame.trimEnd()))
  const receive = (data: Buffer) => peer.receive(String(data))
  ws.on('message', receive)
  ws.on('error', () => ws.terminate())
  ws.on('close', () => peer.close())
  try {
    let fingerprint = ''
    ws.once('upgrade', res => { fingerprint = (res.socket as TLSSocket).getPeerCertificate().fingerprint256.replaceAll(':', '').toLowerCase() })
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve)
      ws.once('error', reject)
      ws.once('close', () => reject(new Error('WebSocket closed'))) // i18n-ignore: protocol
    })
    if (!fingerprint || (pin && fingerprint !== pin)) throw new RuntimePermanentError('HTTPS certificate mismatch', 'host-key') // i18n-ignore: protocol
    const clientNonce = newDeviceNonce()
    const hello = await peer.request('device.hello', { nonce: clientNonce, protocol: DEVICE_PROTOCOL }, { timeoutMs: 8000 }) as { nonce: string; protocol: number }
    if (!isNonce(hello.nonce) || hello.protocol !== DEVICE_PROTOCOL) throw new Error(INVALID_LINK)
    return { ws, peer, receive, binding: { clientNonce, serverNonce: hello.nonce, fingerprint } }
  } catch (error) { ws.terminate(); throw error }
}

export async function pairDesktop(link: DesktopLink, expected?: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
  let connection
  for (const url of link.urls) {
    try { connection = await open(url, link.pin); break }
    catch (error) { if (error instanceof RuntimePermanentError) throw error }
  }
  if (!connection) throw new Error('No HTTPS address in the pairing link answered.') // i18n-ignore: protocol
  const { ws, peer, binding } = connection
  try {
    const text = pairText(binding, link.codeId, pub)
    const welcome = await peer.request('device.pair', {
      codeId: link.codeId, publicKey: pub, name: `AgentKeeper on ${os.hostname()}`, // i18n-ignore: stored device name
      signature: sign('sha256', Buffer.from(text), privateKey).toString('base64url'),
      proof: pairProof(secretKey(link.secret), text).toString('base64url'),
    }, { timeoutMs: 10000 }) as Welcome
    const instanceId = welcome.runtime.instanceId
    if (!isRuntimeInstanceId(instanceId) || (expected && expected !== instanceId) || welcome.runtime.identity !== link.identity
      || welcome.device.scopes.join(',') !== link.scopes || welcome.device.maxAccess !== 'full') {
      await peer.request('device.unpair', {}, { timeoutMs: 3000 })
      throw new Error(INVALID_LINK)
    }
    return { instanceId, urls: link.urls, pin: link.pin, deviceId: welcome.device.id,
      key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
  } finally { ws.terminate() }
}

export async function dialNetwork(url: string, credential: NetworkCredential): Promise<DialedRuntime> {
  if (!credential.urls.includes(url)) throw new Error(INVALID_LINK)
  const { ws, peer, receive, binding } = await open(url, credential.pin)
  try {
    const text = authText(binding, credential.deviceId)
    const signature = sign('sha256', Buffer.from(text), createPrivateKey(credential.key)).toString('base64url')
    const welcome = await peer.request('device.authenticate', { deviceId: credential.deviceId, signature, runtime: true }, { timeoutMs: 10000 }) as Welcome
    if (welcome.runtime.instanceId !== credential.instanceId || !welcome.device.scopes.includes('admin')) throw new RuntimePermanentError('Runtime or grant changed', 'identity-changed') // i18n-ignore: protocol
    ws.off('message', receive)
    const stream = new Duplex({
      read() { ws.resume() },
      write(chunk, _encoding, done) { ws.send(String(chunk).trimEnd(), done) },
      destroy(error, done) { ws.terminate(); done(error) },
    })
    ws.on('message', (data, binary) => {
      const frame = String(data).trimEnd()
      if (binary || frame.includes('\n')) stream.destroy()
      else if (!stream.push(frame + '\n')) ws.pause()
    })
    ws.once('close', () => stream.destroy())
    return { stream, close: () => stream.destroy() }
  } catch (error) {
    ws.terminate()
    if (error instanceof RpcError) throw new RuntimePermanentError('Device authentication failed', 'auth') // i18n-ignore: protocol
    throw error
  }
}
