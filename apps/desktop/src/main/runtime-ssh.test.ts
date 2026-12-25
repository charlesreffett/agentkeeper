import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BridgeFailedError, RuntimePermanentError } from '@agentkeeper/runtime'
import type { RuntimeStatus } from '../shared/runtime-protocol'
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
    expect(sshArgs({ kind: 'ssh', target: 'alice@box' }).join(' ')).toContain('ConnectTimeout=')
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
    const statuses: RuntimeStatus[] = []
    const runtime = new SshRuntime({ connection: { kind: 'ssh', target: 'alice@box' }, capabilities: [], topics: ['*'], onEvent: () => {}, onSnapshot: () => {}, onStatus: (status) => statuses.push(status), sshCommand: ssh })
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
})
