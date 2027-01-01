import { generateKeyPairSync } from 'node:crypto'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import { BridgeFailedError, RuntimePermanentError, RuntimeProtocolError } from '@agentkeeper/runtime'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocketServer } from 'ws'
import { failedStep } from './connection-steps'
import { certificateFingerprint, createSelfSignedIdentity } from './remote/certificate'
import { newDeviceNonce } from './remote/device-protocol'
import { dialNetwork } from './runtime-network'

describe('the step an ssh connection stopped at', () => {
  const ssh = (message: string, exitCode: number | null = 255) => failedStep(new BridgeFailedError(message, 'exited', exitCode))

  it('reads it from what ssh says', () => {
    for (const message of [
      'ssh: Could not resolve hostname box: nodename nor servname provided, or not known',
      'ssh: connect to host 10.0.0.9 port 22: Connection refused',
      'ssh: connect to host box port 22: Operation timed out',
      'kex_exchange_identification: Connection closed by remote host',
    ]) expect(ssh(message)).toBe('reach')
    expect(ssh('Host key verification failed.')).toBe('verify')
    expect(ssh('alice@box: Permission denied (publickey).')).toBe('sign-in')
    expect(ssh('bash: line 1: agentkeeperd: command not found', 127)).toBe('start')
    expect(ssh('curl: (22) The requested URL returned error: 404', 22)).toBe('start')
  })

  it('does not guess', () => {
    expect(ssh('exit 255')).toBeUndefined()
    expect(ssh('Could not run ssh: spawn ssh ENOENT', null)).toBeUndefined()
    expect(failedStep(new BridgeFailedError('not ready in time', 'timeout'))).toBeUndefined()
    expect(failedStep(new Error('anything'))).toBeUndefined()
  })

  it('reads it from what the remote command says', () => {
    for (const code of ['start-failed', 'unreachable', 'upgrading', 'invalid'] as const) expect(failedStep(new BridgeFailedError('x', code))).toBe('start')
    expect(failedStep(new BridgeFailedError('x', 'auth-failed'))).toBe('handshake')
    expect(failedStep(new RuntimeProtocolError('x', 0))).toBe('handshake')
  })
})

describe('the step a paired link stopped at', () => {
  const identity = createSelfSignedIdentity(['127.0.0.1'])
  const pin = certificateFingerprint(identity.cert)
  const cleanup: Array<() => void> = []
  afterEach(() => { for (const step of cleanup.splice(0)) step() })

  /** Answers hello, then does this with the sign-in. */
  async function serve(signIn: 'drop' | 'refuse' | 'not-agentkeeper') {
    const server = https.createServer(identity, (_req, res) => res.end())
    if (signIn !== 'not-agentkeeper') {
      const wss = new WebSocketServer({ server })
      wss.on('connection', (ws) => ws.on('message', (data) => {
        const { id, method } = JSON.parse(String(data)) as { id: number; method: string }
        if (method === 'device.hello') ws.send(JSON.stringify({ jsonrpc: '2.0', id, result: { nonce: newDeviceNonce(), protocol: 1 } }))
        else if (signIn === 'drop') ws.terminate()
        else ws.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32001, message: 'Unknown or revoked device' } }))
      }))
      cleanup.push(() => wss.close())
    }
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanup.push(() => { server.closeAllConnections(); server.close() })
    return `https://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  async function failure(url: string, fingerprint: string | null = pin) {
    const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const error = await dialNetwork(url, { urls: [url], pin: fingerprint, deviceId: 'd', key, instanceId: 'i' }).then(() => null, (reason: Error) => reason)
    return { step: failedStep(error), kind: error instanceof RuntimePermanentError ? error.kind : undefined, message: error?.message }
  }

  it('separates a refusal from a connection that dropped', async () => {
    expect(await failure(await serve('refuse'))).toMatchObject({ step: 'sign-in', kind: 'auth' })
    expect(await failure(await serve('drop'))).toMatchObject({ step: 'sign-in', kind: undefined })
  })

  it('tells an address nobody answers from one that is not this runtime', async () => {
    const url = await serve('not-agentkeeper')
    expect(await failure(url)).toMatchObject({ step: 'verify', kind: undefined })
    expect(await failure(url, null)).toMatchObject({ step: 'verify', kind: undefined })
    expect(await failure(await serve('refuse'), '0'.repeat(64))).toMatchObject({ step: 'verify', kind: 'host-key' })
    for (const step of cleanup.splice(0)) step()
    const gone = await failure(url)
    expect(gone).toMatchObject({ step: 'reach', kind: undefined })
    expect(gone.message).toBeTruthy()
  })
})
