import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import os from 'node:os'
import { Duplex } from 'node:stream'
import type { TLSSocket } from 'node:tls'
import { RPC_ERRORS, RpcPeer, RpcError, RuntimePermanentError, type DialedRuntime } from '@agentkeeper/runtime'
import { WebSocket } from 'ws'
import { authText, DEVICE_PROTOCOL, isNonce, newDeviceNonce, pairProof, pairText, secretKey } from './remote/device-protocol'
import { networkStep, noteStep } from './connection-steps'
import type { DesktopLink } from '../shared/desktop-link'
import type { ConnectionStep } from '../shared/ipc-contract'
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
  let opened = false
  try {
    let fingerprint = ''
    ws.once('upgrade', res => { fingerprint = (res.socket as TLSSocket).getPeerCertificate().fingerprint256.replaceAll(':', '').toLowerCase() })
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve)
      ws.once('error', reject)
      ws.once('close', () => reject(new Error('WebSocket closed'))) // i18n-ignore: protocol
    })
    opened = true
    if (!fingerprint || (pin && fingerprint !== pin)) throw new RuntimePermanentError('HTTPS certificate mismatch', 'host-key') // i18n-ignore: protocol
    const clientNonce = newDeviceNonce()
    const hello = await peer.request('device.hello', { nonce: clientNonce, protocol: DEVICE_PROTOCOL }, { timeoutMs: 8000 }) as { nonce: string; protocol: number }
    if (!isNonce(hello.nonce) || hello.protocol !== DEVICE_PROTOCOL) throw new Error(INVALID_LINK)
    return { ws, peer, receive, binding: { clientNonce, serverNonce: hello.nonce, fingerprint } }
  } catch (error) {
    ws.terminate()
    // Node reports a name with several addresses this way, without a message of its own.
    if (error instanceof AggregateError && !error.message) error.message = (error.errors[0] as Error | undefined)?.message ?? 'Connection failed' // i18n-ignore: protocol
    const step = opened ? 'verify' : networkStep(error)
    if (step) noteStep(error, step)
    throw error
  }
}

export async function pairDesktop(link: DesktopLink, expected?: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
  let connection
  const unanswered: string[] = []
  let refusal: RuntimePermanentError | undefined
  for (const url of link.urls) {
    try { connection = await open(url, link.pin); break }
    catch (error) {
      // An address on another network can belong to somebody else's machine.
      if (error instanceof RuntimePermanentError) refusal ??= error
      unanswered.push(`${url}: ${(error as Error).message}`)
    }
  }
  if (!connection) throw refusal ?? new Error(`No HTTPS address in the pairing link answered. ${unanswered.join('; ')}`) // i18n-ignore: protocol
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
  let step: ConnectionStep = 'sign-in'
  try {
    const text = authText(binding, credential.deviceId)
    const signature = sign('sha256', Buffer.from(text), createPrivateKey(credential.key)).toString('base64url')
    const welcome = await peer.request('device.authenticate', { deviceId: credential.deviceId, signature, runtime: true }, { timeoutMs: 10000 }) as Welcome
    step = 'handshake'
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
    // A timeout or a dropped connection is no refusal, so those are tried again.
    const failure = error instanceof RpcError && error.code === RPC_ERRORS.unauthenticated
      ? new RuntimePermanentError('Device authentication failed', 'auth') // i18n-ignore: protocol
      : error
    noteStep(failure, step)
    throw failure
  }
}
