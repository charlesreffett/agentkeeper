import { describe, expect, it } from 'vitest'
import { CodexHarnessAdapter, codexModelsFromList, codexPermissionModes, codexFailureMessage, extractCodexTurn, extractText, meaningfulStderr, promptForTurn } from './codex'
import type { HarnessSessionOptions } from '@agentkeeper/core'

describe('Codex harness input', () => {
  it('extracts the queued plain-text message used to start a live session', () => {
    expect(extractText('test')).toBe('test')
  })

  it('uses the first queued message instead of the empty live-session prompt', async () => {
    async function* messages() {
      yield { type: 'user' as const, message: { role: 'user' as const, content: 'test' } }
    }

    await expect(promptForTurn('', messages())).resolves.toBe('test')
  })

  it('preserves text blocks around non-text attachments', () => {
    expect(extractText([
      { type: 'text', text: 'Attached context' },
      { type: 'image', source: { type: 'base64', data: 'ignored' } },
      { type: 'text', text: 'Please investigate' },
    ])).toBe('Attached context\nPlease investigate')
  })

  it('preserves base64 image blocks for Codex CLI image arguments', () => {
    expect(extractCodexTurn([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aW1hZ2U=' } },
      { type: 'text', text: 'What is shown?' },
    ])).toEqual({
      prompt: 'What is shown?',
      images: [{ mediaType: 'image/png', data: 'aW1hZ2U=' }],
    })
  })
})

describe('Codex failure reporting', () => {
  it('reads the failure from turn.failed and error events', () => {
    expect(codexFailureMessage({ type: 'turn.failed', error: { message: "You've hit your usage limit." } })).toBe("You've hit your usage limit.")
    expect(codexFailureMessage({ type: 'error', message: 'stream disconnected' })).toBe('stream disconnected')
    expect(codexFailureMessage({ type: 'item.completed' })).toBeUndefined()
  })

  it('drops the stdin banner from stderr', () => {
    expect(meaningfulStderr('Reading additional input from stdin...\n')).toBe('')
    expect(meaningfulStderr('Reading prompt from stdin...\nboom\n')).toBe('boom')
  })
})

describe('Codex prediction isolation', () => {
  it('uses a supported ephemeral read-only exec instead of bypass mode', () => {
    const adapter = new CodexHarnessAdapter() as unknown as {
      args: (prompt: string, options: HarnessSessionOptions, imagePaths?: string[]) => string[]
    }
    const args = adapter.args('predict', { cwd: '/tmp', purpose: 'composer-prediction' })

    expect(args).toContain('--ephemeral')
    expect(args).toContain('read-only')
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox')
  })

  it.each([undefined, 'existing-thread'])('keeps developer instructions out of user input on resume=%s', (resume) => {
    const adapter = new CodexHarnessAdapter() as unknown as {
      args: (prompt: string, options: HarnessSessionOptions) => string[]
    }
    const instructions = 'Reply in English.\nKeep "quoted" identifiers and \\paths.'
    const args = adapter.args('PR it', { cwd: '/tmp', resume, systemPrompt: instructions })
    expect(args.slice(-2)).toEqual(['--', 'PR it'])
    expect(args).toContain(`developer_instructions=${JSON.stringify(instructions)}`)
    if (resume) expect(args.slice(0, 3)).toEqual(['exec', 'resume', resume])
  })

  it('passes every staged image through the native Codex image flag', () => {
    const adapter = new CodexHarnessAdapter() as unknown as {
      args: (prompt: string, options: HarnessSessionOptions, imagePaths?: string[]) => string[]
    }
    const args = adapter.args('inspect', { cwd: '/tmp' }, ['/tmp/one.png', '/tmp/two.jpg'])

    expect(args).toEqual(expect.arrayContaining([
      '--image', '/tmp/one.png', '--image', '/tmp/two.jpg', 'inspect',
    ]))
  })

  it('terminates image options before the positional prompt', () => {
    const adapter = new CodexHarnessAdapter() as unknown as {
      args: (prompt: string, options: HarnessSessionOptions, imagePaths?: string[]) => string[]
    }
    const args = adapter.args('inspect this image', { cwd: '/tmp' }, ['/tmp/one.png'])

    expect(args.slice(-2)).toEqual(['--', 'inspect this image'])
  })
})

describe('Codex model catalog', () => {
  it('maps app-server model/list entries with every reported effort and drops hidden models', () => {
    expect(codexModelsFromList([
      { id: 'gpt-6.3-astra', model: 'gpt-6.3-astra', displayName: 'GPT-6.3-Astra', description: 'Most capable.', hidden: false, isDefault: true,
        defaultReasoningEffort: 'low',
        supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'max' }, { reasoningEffort: 'ultra' }, { reasoningEffort: 'persistent' }] },
      { id: 'secret', model: 'secret', displayName: 'Secret', hidden: true, supportedReasoningEfforts: [] },
      { id: 'gpt-6-luna', model: 'gpt-6-luna', displayName: '', hidden: false, defaultReasoningEffort: 'medium', supportedReasoningEfforts: [] },
      null,
    ])).toEqual([
      { value: 'gpt-6.3-astra', label: 'GPT-6.3-Astra', description: 'Most capable.', provider: 'OpenAI', supportsEffort: true,
        effortLevels: ['low', 'max', 'ultra', 'persistent'], defaultEffort: 'low', isDefault: true },
      { value: 'gpt-6-luna', label: 'gpt-6-luna', provider: 'OpenAI', supportsEffort: false },
    ])
  })
})

describe('Codex sandbox modes', () => {
  const adapter = new CodexHarnessAdapter() as unknown as {
    args: (prompt: string, options: HarnessSessionOptions) => string[]
  }

  it('lists the sandbox values from exec --help with full access as default', () => {
    expect(codexPermissionModes(`  -s, --sandbox <SANDBOX_MODE>
          Select the sandbox policy
          [possible values: read-only, workspace-write, danger-full-access]
      --approve-for-me`).map((m) => [m.value, m.isDefault ?? false])).toEqual([
      ['read-only', false], ['workspace-write', false], ['danger-full-access', true],
    ])
  })

  it('passes a chosen sandbox and keeps bypass for full access', () => {
    const sandboxed = adapter.args('x', { cwd: '/tmp', permissionMode: 'workspace-write' })
    expect(sandboxed).toEqual(expect.arrayContaining(['--sandbox', 'workspace-write']))
    expect(sandboxed).not.toContain('--dangerously-bypass-approvals-and-sandbox')
    expect(adapter.args('x', { cwd: '/tmp', permissionMode: 'danger-full-access' })).toContain('--dangerously-bypass-approvals-and-sandbox')
    expect(adapter.args('x', { cwd: '/tmp' })).toContain('--dangerously-bypass-approvals-and-sandbox')
  })
})
