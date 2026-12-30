import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  HarnessAdapter,
  HarnessCapabilities,
  HarnessEvent,
  HarnessModelInfo,
  HarnessPermissionMode,
  HarnessSessionOptions,
} from '@agentkeeper/core'
import { nextPromptForTurn } from './codex'

// Everything in this file is test tooling: a harness with no model behind it,
// so a server and its approval and replay paths can be smoke tested without
// any Claude or Codex login. Registered only when AGENTKEEPER_STUB_HARNESS=1.

export const STUB_HARNESS_ENV = 'AGENTKEEPER_STUB_HARNESS'
const run = promisify(execFile)

function delayMs(): number {
  const value = Number(process.env['AGENTKEEPER_STUB_DELAY_MS'])
  return Number.isFinite(value) && value >= 0 ? value : 120
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

async function shell(command: string, args: string[], cwd: string): Promise<string> {
  try {
    const { stdout } = await run(command, args, { cwd, timeout: 15_000 })
    return stdout.trim()
  } catch (error) {
    return `(${command} failed: ${(error as Error).message.split('\n')[0]})` // i18n-ignore: test harness
  }
}

/**
 * Replies to each turn by streaming words. Prompt keywords drive the paths a
 * smoke test needs: `approval` asks for a command approval and runs `whoami`
 * when allowed, `commit` also commits a file with the account's git identity,
 * `slow` streams long enough to kill the runtime mid-turn, `quota` stops at a
 * usage limit, and `badauth` stops with an error that is not retried.
 */
export class StubHarnessAdapter implements HarnessAdapter {
  readonly id = 'stub'
  readonly name = 'Stub (test harness)' // i18n-ignore: test harness
  readonly capabilities: HarnessCapabilities = {
    mcpServers: false, disallowedTools: false, systemPromptAppend: false,
    permissionModes: true, effort: false, commands: false, skills: false,
    agencies: false, modelSelection: 'turn', customModels: false,
    skillInvocation: 'none', approvals: true, commandPolicy: 'when-asked',
  }

  async *runSession(prompt: string, options: HarnessSessionOptions): AsyncIterable<HarnessEvent> {
    const signal = options.abortController?.signal
    let turn = options.messageQueue ? await nextPromptForTurn(options.messageQueue) : prompt
    if (turn === undefined) return
    const sessionId = options.resume ?? randomUUID()
    yield { type: 'system', subtype: 'init', session_id: sessionId, model: 'stub' }
    const transcript = path.join(this.getSessionsRoot(), this.encodeCwd(options.cwd), `${sessionId}.jsonl`)
    fs.mkdirSync(path.dirname(transcript), { recursive: true })
    const keep = (type: 'user' | 'assistant', text: string) => fs.appendFileSync(transcript, `${JSON.stringify({
      type, uuid: randomUUID(), sessionId, timestamp: new Date().toISOString(), message: { role: type, content: [{ type: 'text', text }] },
    })}\n`)
    while (!signal?.aborted) {
      keep('user', turn)
      if (process.env.AGENTKEEPER_STUB_CHAIN === '1' && /^ak-chain-test:[012]:\w+$/m.test(turn)) {
        const { stubDelegation } = await import('./stub-delegation')
        turn = await stubDelegation(turn, options)
      }
      if (/\bquota\b/i.test(turn)) throw new Error('usage limit reached') // i18n-ignore: test harness
      if (/\bbadauth\b/i.test(turn)) throw new Error('401 unauthorized: invalid api key') // i18n-ignore: test harness
      let text = ''
      const emit = (chunk: string): HarnessEvent => {
        text += chunk
        return { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: chunk } }, session_id: sessionId }
      }
      const words = [`stub reply as ${os.userInfo().username}:`, ...turn.split(/\s+/).filter(Boolean)] // i18n-ignore: test harness
      const repeats = /\bslow\b/i.test(turn) ? 40 : 1
      for (let r = 0; r < repeats && !signal?.aborted; r++) {
        for (const word of words) {
          if (signal?.aborted) break
          await sleep(delayMs(), signal)
          yield emit(`${text ? ' ' : ''}${word}`)
        }
      }
      if (/\b(approval|commit)\b/i.test(turn) && options.approvals && !signal?.aborted) {
        const command = /\bcommit\b/i.test(turn) ? 'git commit -m "stub commit"' : 'whoami'
        const decision = await options.approvals.request({
          id: randomUUID(),
          kind: 'command',
          title: `Run ${command}`, // i18n-ignore: test harness
          toolName: 'Bash',
          command,
          cwd: options.cwd,
          options: [
            { id: 'allow', label: 'Allow', decision: 'allow', scope: 'once' }, // i18n-ignore: test harness
            { id: 'deny', label: 'Deny', decision: 'deny', scope: 'once' }, // i18n-ignore: test harness
          ],
        }, signal)
        if (decision.optionId === 'allow') {
          if (command === 'whoami') {
            yield emit(`\nwhoami: ${await shell('whoami', [], options.cwd)}`)
          } else {
            const file = path.join(options.cwd, `stub-${Date.now()}.txt`)
            await shell('sh', ['-c', `echo stub > "${file}" && git add "${file}" && git commit -q -m "stub commit"`], options.cwd) // i18n-ignore: test harness
            yield emit(`\ncommitted as: ${await shell('git', ['log', '-1', '--format=%an <%ae>'], options.cwd)}`)
          }
        } else {
          yield emit('\napproval denied')
        }
      }
      keep('assistant', text)
      yield { type: 'assistant', session_id: sessionId, message: { role: 'assistant', content: [{ type: 'text', text }], model: 'stub' } }
      yield { type: 'result', subtype: 'success', session_id: sessionId, result: text, total_cost_usd: 0 }
      if (!options.messageQueue) return
      turn = await nextPromptForTurn(options.messageQueue)
      if (turn === undefined) return
    }
  }

  async runPrompt(prompt: string): Promise<string> {
    // The instruction comes first; the text it is about names a session usefully.
    return `stub: ${prompt.trim().split('\n').at(-1)?.slice(0, 60)}`
  }

  async getSupportedModels(): Promise<HarnessModelInfo[]> {
    return [{ value: 'stub', label: 'Stub', isDefault: true }] // i18n-ignore: test harness
  }

  async getPermissionModes(): Promise<HarnessPermissionMode[]> {
    return [
      { value: 'ask', label: 'Ask before commands', isDefault: true, requiresApproval: true }, // i18n-ignore: test harness
      { value: 'bypassPermissions', label: 'Full access' }, // i18n-ignore: test harness
    ]
  }

  getSessionsRoot() { return path.join(os.homedir(), '.agentkeeper-stub', 'sessions') }
  getCommandLocations() { return [] }
  getSkillLocations() { return [] }
  getPluginsDir() { return path.join(os.homedir(), '.agentkeeper-stub', 'plugins') }
  getSettingsPath() { return path.join(os.homedir(), '.agentkeeper-stub', 'settings.json') }
  async runCLI(): Promise<string> { return '' }
  async resolveAuth() { return { type: 'none' } }
  async probeAvailability() { return { available: true } }
  async probeAuthDetail() { return { type: 'none', status: 'not-required' as const } }
  encodeCwd(cwd: string) { return cwd.replaceAll('/', '-') }
}
