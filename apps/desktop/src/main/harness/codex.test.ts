import { describe, expect, it } from 'vitest'
import { CodexHarnessAdapter, codexFailureMessage, extractCodexTurn, extractText, meaningfulStderr, promptForTurn } from './codex'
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
