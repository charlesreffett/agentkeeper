import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROTOCOL_VERSION, RUNTIME_METHODS, BridgeFailedError, RuntimePermanentError } from '@agentkeeper/runtime'
import type { HostStatus } from '../shared/runtime-protocol'
import { configureRuntimeEnvironment } from './runtime/environment'
import { classifySshFailure, sshArgs, SshRuntime } from './runtime-ssh'

const kind = (message: string, exitCode: number, connectedBefore = false) => {
  const result = classifySshFailure(new BridgeFailedError(message, 'exited', exitCode), connectedBefore)
  return result instanceof RuntimePermanentError ? result.kind : 'transient'
}

describe('ssh failures', () => {
  it('stops for failures a person has to fix', () => {
    expect(kind('alice@box: Permission denied (publickey).', 255)).toBe('auth')
    expect(kind('alice@box: Permission denied (publickey,password,keyboard-interactive).', 255)).toBe('auth')
    // Must stay linear: this text comes from the server.
    expect(kind(`Permission denied (${'a'.repeat(50_000)}`, 255)).toBe('transient')
    expect(kind('Host key verification failed.', 255)).toBe('host-key')
    expect(kind('bash: line 1: agentkeeperd: command not found', 127)).toBe('not-installed')
  })

  it('keeps retrying outages', () => {
    for (const message of ['connect to host box port 22: Connection refused', 'Operation timed out', 'Could not resolve hostname box', 'Connection reset by peer']) {
      expect(kind(`ssh: ${message}`, 255)).toBe('transient')
    }
    expect(kind('exit 1', 1)).toBe('transient')
  })

  it('treats a command that disappears after a connection as an install in progress', () => {
    expect(kind('bash: line 1: agentkeeperd: command not found', 127, true)).toBe('transient')
  })

  it('bounds the time ssh spends on a host that does not answer', () => {
    expect(sshArgs({ target: 'alice@box' }).join(' ')).toContain('ConnectTimeout=')
  })
})

describe.skipIf(process.platform === 'win32')('SshRuntime', () => {
  const cleanup: Array<() => void> = []
  afterEach(() => { for (const step of cleanup.splice(0).reverse()) step() })

  it('reports an auth failure once, then connects again only on retry()', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-ssh-'))
    const calls = path.join(dir, 'calls')
    const ssh = path.join(dir, 'ssh')
    fs.writeFileSync(ssh, `#!/bin/sh\necho x >> '${calls}'\necho 'alice@box: Permission denied (publickey).' >&2\nexit 255\n`, { mode: 0o755 })
    const statuses: HostStatus[] = []
    const runtime = new SshRuntime({ connection: { target: 'alice@box' }, capabilities: [], topics: ['*'], onEvent: () => {}, onSnapshot: () => {}, onStatus: (status) => statuses.push(status), sshCommand: ssh })
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }), () => { void runtime.stop() })
    expect(await runtime.start()).toBe(false)
    expect(statuses).toMatchObject([{ state: 'failed', failure: 'auth' }])
    await new Promise((resolve) => setTimeout(resolve, 900))
    const attempts = () => fs.readFileSync(calls, 'utf8').trim().split('\n').length
    expect(attempts()).toBe(1)
    runtime.retry()
    await vi.waitFor(() => expect(statuses).toHaveLength(2), 5_000)
    expect(attempts()).toBe(2)
  })

  describe('to a disposable environment', () => {
    /** ssh fails with the given messages in turn, then keeps repeating the last one. */
    function failing(messages: string[]) {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-ssh-'))
      configureRuntimeEnvironment({ info: { version: 'test', packaged: false }, paths: { userData: dir, temp: dir } })
      const calls = path.join(dir, 'calls')
      const ssh = path.join(dir, 'ssh')
      const cases = messages.map((message, i) => `${i === messages.length - 1 ? '*' : i + 1}) echo '${message}' >&2;;`)
      fs.writeFileSync(ssh, `#!/bin/sh\necho x >> '${calls}'\ncase $(wc -l < '${calls}' | tr -d ' ') in\n${cases.join('\n')}\nesac\nexit 255\n`, { mode: 0o755 })
      const statuses: HostStatus[] = []
      const runtime = new SshRuntime({
        connection: { target: 'ssh://dev@127.0.0.1:1', environment: { id: 'ak-0123456789ab', identity: 'agentkeeper', managedBy: 'local' } },
        capabilities: [], topics: ['*'], onEvent: () => {}, onSnapshot: () => {}, onStatus: (status) => statuses.push(status), sshCommand: ssh, backoff: { initialMs: 1, maxMs: 2 },
      })
      cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }), () => { void runtime.stop() })
      return { runtime, statuses, attempts: () => fs.readFileSync(calls, 'utf8').trim().split('\n').length }
    }
    const refused = 'connect to host 127.0.0.1 port 1: Connection refused'
    const denied = 'dev@127.0.0.1: Permission denied (publickey).'

    it('waits out a boot that refuses the key at first, but not a key that stays refused', async () => {
      const { runtime, statuses, attempts } = failing([denied, denied, refused, denied])
      expect(await runtime.start()).toBe(false)
      expect(statuses).toMatchObject([{ state: 'failed', failure: 'auth' }])
      expect(attempts()).toBe(9)
    })

    it('refuses another host key at once', async () => {
      const { runtime, statuses, attempts } = failing(['Host key verification failed.'])
      expect(await runtime.start()).toBe(false)
      expect(statuses).toMatchObject([{ state: 'failed', failure: 'host-key' }])
      expect(attempts()).toBe(1)
    })

    it('stops redialing one that is gone, and starts over on retry()', async () => {
      const { runtime, statuses, attempts } = failing([refused])
      expect(await runtime.start()).toBe(false)
      expect(statuses).toMatchObject([{ state: 'failed', failure: 'environment-stopped' }])
      expect(attempts()).toBe(25)
      runtime.retry()
      await vi.waitFor(() => expect(attempts()).toBe(50), 10_000)
    })
  })
})

describe.skipIf(process.platform === 'win32')('SSH routes', () => {
  it.each(['same', 'different', 'missing'])('checks a backup with a %s ID before subscribing', async (identity) => {
    const instanceId = '116d3963-13f4-42e3-b543-f5c71f6303da'
    const id = identity === 'same' ? instanceId : identity === 'missing' ? undefined : '216d3963-13f4-42e3-b543-f5c71f6303da'
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ak-ssh-'))
    const ssh = path.join(dir, 'ssh')
    const calls = path.join(dir, 'calls')
    fs.writeFileSync(ssh, `#!/usr/bin/env node
const log = value => require('fs').appendFileSync(${JSON.stringify(calls)}, value + '\\n')
const target = process.argv[process.argv.indexOf('--') + 1]
log(target)
if (target !== 'backup') process.exit(255)
console.log(JSON.stringify({ jsonrpc: '2.0', method: '${RUNTIME_METHODS.bridgeReady}', params: { protocol: ${PROTOCOL_VERSION} } }))
require('readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  log(method)
  const result = method === '${RUNTIME_METHODS.hello}' ? ${JSON.stringify({ instance: { instanceId: id } })} : { events: [], seq: 0 }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
})
`, { mode: 0o755 })
    const statuses: HostStatus[] = []
    const runtime = new SshRuntime({
      connection: { target: 'primary', alternateTargets: ['backup'], instanceId },
      capabilities: [], topics: ['*'], onEvent: () => {}, onSnapshot: () => {},
      onStatus: status => statuses.push(status), sshCommand: ssh, backoff: { initialMs: 1, maxMs: 5 },
    })
    try {
      expect(await runtime.start(3000)).toBe(identity === 'same')
      expect(fs.readFileSync(calls, 'utf8').trim().split('\n')).toEqual([
        'primary', 'backup', RUNTIME_METHODS.hello, ...(identity === 'same' ? [RUNTIME_METHODS.subscribe] : []),
      ])
      if (identity !== 'same') expect(statuses.at(-1)).toMatchObject({ state: 'failed', failure: 'identity-changed' })
    } finally {
      await runtime.stop()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
