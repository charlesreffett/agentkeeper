import { describe, expect, it } from 'vitest'
import type { Agent, TranscriptEvent } from '@shared/ipc-contract'
import { findRecipient, sentMessages } from './agentMessages'

const agent = (roleId: string, index: number) => ({ localId: `${roleId}#${index}`, roleId, roleInstanceIndex: index }) as Agent
const got = (text: string) => [{ role: 'user', content: [{ type: 'text', text }] }] as TranscriptEvent[]
const use = (name: string, input: unknown) => ({ type: 'tool_use' as const, id: 'x', name, input })
const agents = [agent('planner', 1), agent('developer', 1), agent('developer', 2)]

describe('messages to teammates', () => {
  it('reads both tools under any prefix', () => {
    const one = { to: 'developer', content: 'a' }
    expect(sentMessages(use('mcp__agentkeeper__send_message', one))).toEqual([one])
    expect(sentMessages(use('send_messages', { messages: [one, null, { to: 1 }] }))).toEqual([one])
    expect(sentMessages(use('SendMessage', one))).toEqual([])
    expect(sentMessages(use('send_message', undefined))).toEqual([])
  })

  it('finds who got one', () => {
    const find = (to: string, events = {}) => findRecipient({ to, content: 'fix it' }, agents, events)?.localId
    expect(find('developer-2')).toBe('developer#2')
    expect(find('planner')).toBe('planner#1')
    expect(find('nobody')).toBeUndefined()
    expect(find('developer')).toBeUndefined()
    expect(find('developer', { 'developer#1': got('other'), 'developer#2': got('[message from peer]\n\nfix it\n') })).toBe('developer#2')
  })
})
