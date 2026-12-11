import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

const fakeCodexDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-fake-'))
const fakeCodex = path.join(fakeCodexDir, 'fake-codex.js')
fs.writeFileSync(fakeCodex, `#!/usr/bin/env node
const prompt = process.argv.at(-1)
const send = (event) => process.stdout.write(JSON.stringify(event) + '\\n')
send({ type: 'thread.started', thread_id: 'thread-1' })
send({ type: 'item.completed', item: { type: 'agent_message', text: 'echo:' + prompt } })
`, { mode: 0o755 })

vi.mock('./bin', () => ({ resolveBin: () => fakeCodex }))
// Harness configuration reads secrets from the OS keychain; tests must never
// touch the real keychain, and CI runners have none.
vi.mock('../secrets', () => ({ harnessSecrets: { get: async () => null } }))

const { CodexHarnessAdapter } = await import('./codex')

afterAll(() => fs.rmSync(fakeCodexDir, { recursive: true, force: true }))

describe('Codex queued turns', () => {
  it('resumes a fresh exec process for every queued message', async () => {
    async function* messages() {
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'first' } }
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'second' } }
    }
    const results: unknown[] = []
    const adapter = new CodexHarnessAdapter()

    for await (const event of adapter.runSession('', { cwd: fakeCodexDir, messageQueue: messages() })) {
      if (event.type === 'result') results.push(event.result)
    }

    expect(results).toEqual(['echo:first', 'echo:second'])
  })
})
