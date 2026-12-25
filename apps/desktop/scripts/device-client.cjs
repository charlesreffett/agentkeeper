// A minimal paired device, as docs/runtime/device-protocol.md describes it.
const crypto = require('node:crypto')
const { WebSocket } = require('ws')

const nonce = () => crypto.randomBytes(32).toString('base64url')

function newDeviceKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return { publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'), privateKey }
}

function parseLink(link) {
  const params = new URL(link).searchParams
  const [codeId, secret] = params.get('code').replace(/^akp_/, '').split('.')
  return { urls: params.getAll('url'), fingerprint: params.get('fp'), tls: params.get('tls'), identity: params.get('as'), codeId, secret }
}

async function open(url, fingerprint) {
  const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/device`, { rejectUnauthorized: false })
  let served = null
  ws.once('upgrade', (response) => { served = response.socket.getPeerCertificate().fingerprint256.replaceAll(':', '').toLowerCase() })
  const closed = new Promise((resolve) => ws.once('close', resolve))
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject) })
  if (served !== fingerprint) { ws.terminate(); throw new Error('certificate does not match the pinned fingerprint') }
  let next = 1
  const pending = new Map()
  const events = []
  ws.on('message', (data) => {
    const message = JSON.parse(String(data))
    if (message.method === 'events.event') { events.push(message.params); return }
    const entry = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) entry?.reject(Object.assign(new Error(message.error.message), { status: message.error.data?.status }))
    else entry?.resolve(message.result)
  })
  ws.on('close', () => { for (const entry of pending.values()) entry.reject(new Error('connection closed')) })
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) { reject(new Error('connection closed')); return }
    const id = next++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
  })
  const clientNonce = nonce()
  const { nonce: serverNonce } = await call('device.hello', { nonce: clientNonce, protocol: 1 })
  return { call, events, closed, close: () => ws.close(), serverNonce, clientNonce }
}

const sign = (key, text) => crypto.sign('sha256', Buffer.from(text), key.privateKey).toString('base64url')

async function pair(link, key, name) {
  const { urls, fingerprint, codeId, secret } = parseLink(link)
  const connection = await open(urls[0], fingerprint)
  const text = ['agentkeeper-device-pair-v1', fingerprint, codeId, connection.serverNonce, connection.clientNonce, key.publicKey].join('\n')
  const proof = crypto.createHmac('sha256', crypto.createHash('sha256').update(secret).digest()).update(text).digest('base64url')
  const welcome = await connection.call('device.pair', { codeId, name, publicKey: key.publicKey, proof, signature: sign(key, text) })
  return { ...connection, welcome }
}

async function signIn(url, fingerprint, key, deviceId) {
  const connection = await open(url, fingerprint)
  const text = ['agentkeeper-device-auth-v1', fingerprint, deviceId, connection.serverNonce, connection.clientNonce].join('\n')
  const welcome = await connection.call('device.authenticate', { deviceId, signature: sign(key, text) })
  return { ...connection, welcome }
}

module.exports = { newDeviceKey, pair, parseLink, signIn }
