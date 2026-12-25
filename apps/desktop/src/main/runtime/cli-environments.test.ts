import { describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../shared/ipc-contract'
import type { EnvironmentInfo } from '../../shared/environments'
import { runEnvironmentCommand } from './cli-environments'

const environment = { id: 'ak-0123456789ab', name: 'box', state: 'ready', operation: null, destination: null, orphan: false, error: null } as EnvironmentInfo
const preview = { id: environment.id, name: 'box', notInspected: null, repositories: [{ path: '/w', uncommitted: 2, unpushed: 1, stashes: 0 }], incomplete: false, activeSessions: 1, confirmation: 'seen' }

function run(answers: Record<string, unknown>, args: string[], options: object = {}) {
  const lines: string[] = []
  const call = vi.fn(async (method: string, ..._params: unknown[]) => {
    const answer = answers[method]
    return Array.isArray(answer) && answer.length > 1 ? [answer.shift()] : answer
  })
  const code = runEnvironmentCommand({ call, print: (line) => lines.push(line), options: { json: false, yes: false, ...options }, pollMs: 1 }, args[0], args[1])
  return { code, lines, call }
}

describe('agentkeeperd env', () => {
  it('shows what would be lost and destroys only with --yes', async () => {
    const answers = { [IPC_CHANNELS.environmentsPreviewDestroy]: preview, [IPC_CHANNELS.environmentsDestroy]: { status: 'done', environment: { ...environment, state: 'destroyed' } } }
    const asked = run(answers, ['destroy', environment.id])
    expect(await asked.code).toBe(2)
    expect(asked.lines.join('\n')).toContain('/w: 2 uncommitted, 1 unpushed')
    expect(asked.call).toHaveBeenCalledTimes(1)
    const confirmed = run(answers, ['destroy', environment.id], { yes: true })
    expect(await confirmed.code).toBe(0)
    expect(confirmed.call).toHaveBeenLastCalledWith(IPC_CHANNELS.environmentsDestroy, environment.id, 'seen')
  })

  it('fails when the environment is not verified as destroyed', async () => {
    const { code } = run({ [IPC_CHANNELS.environmentsPreviewDestroy]: preview, [IPC_CHANNELS.environmentsDestroy]: { status: 'done', environment: { ...environment, state: 'failed' } } }, ['destroy', environment.id], { yes: true })
    expect(await code).toBe(1)
  })

  it('waits for create and reports failure', async () => {
    const busy = { ...environment, state: 'creating', operation: 'create' }
    const answers = { 'internal:environmentService.create': busy, [IPC_CHANNELS.environmentsList]: [busy, { ...environment, state: 'failed', error: 'no' }] }
    const { code, lines } = run(answers, ['create', 'docker'], { project: '/p' })
    expect(await code).toBe(1)
    expect(lines.join()).toContain('error: no')
  })

  it('rejects unknown commands and missing ids', async () => {
    await expect(run({}, ['nope']).code).rejects.toThrow(/unknown/)
    await expect(run({}, ['suspend']).code).rejects.toThrow(/environment id/)
  })
})
