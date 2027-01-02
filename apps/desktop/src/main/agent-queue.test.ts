import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Msg = { type: 'user'; message: { role: 'user'; content: unknown }; uuid?: string }
type Event = Record<string, unknown>

const h = vi.hoisted(() => {
  const sent: Array<{ channel: string; payload: unknown }> = []
  const agents = new Map<string, Record<string, unknown>>()
  const sessions = new Map<string, Record<string, unknown>>()
  const rows = new Map<string, unknown>()
  const assignments: Array<{ id: string; parentSessionId: string; workerSessionId: string; status: string; delivery?: string; result?: string | null }> = []
  return { resultListener: (_id: string) => {}, assignments, sent, agents, sessions, rows, harness: null as unknown, language: 'none' as string, orchestrationEnabled: false, mcpServers: [] as unknown[] }
})

vi.mock('./session-assignments', () => ({
  onAssignmentResult: (listener: (id: string) => void) => { h.resultListener = listener },
  markAssignmentDelivery: (parent: string, ids: string[], delivery: string) => {
    for (const entry of h.assignments) if (entry.parentSessionId === parent && ids.includes(entry.id) && entry.delivery === 'pending') entry.delivery = delivery
  },
  listAssignments: (id: string) => h.assignments.filter(entry => entry.parentSessionId === id),
  updateAssignment: (id: string, worker: string, status: string) => {
    const entry = h.assignments.find(entry => entry.id === id && entry.workerSessionId === worker && ['queued', 'running'].includes(entry.status))
    if (entry) entry.status = status
    return !!entry
  },
}))

vi.mock('./turn-snapshots', () => ({ beginTurn: vi.fn(async () => {}), endTurn: vi.fn(async () => {}), takeRevertNotice: () => null }))

vi.mock('./context-store', () => ({
  storedImages: () => [], digest: (s: string) => s, readContext: () => null, writeContext: vi.fn(), rememberLine: vi.fn(), captureImages: vi.fn(), imageIds: () => [],
}))
vi.mock('electron', () => ({
  webContents: {
    getAllWebContents: () => [{ isDestroyed: () => false, send: (channel: string, payload: unknown) => h.sent.push({ channel, payload }) }],
  },
}))
vi.mock('./harness/index', () => ({ getHarness: () => h.harness }))
vi.mock('./settings', () => ({ settingsStore: { get: () => ({ sessionOrchestrationEnabled: h.orchestrationEnabled, mcpServers: h.mcpServers }) } }))
vi.mock('./capabilities', () => ({ getCapabilities: async (id: string) => ({ agencies: id !== 'codex' }) }))
vi.mock('./models', () => ({ getAvailableModels: async () => ({ models: [] }), historyBudget: async () => 40_000, validateCustomModel: async (_h: string, m: string) => m, effortForModel: async (_h: string, _m: string, e?: string) => e }))
vi.mock('./usage/scanner', () => ({ scheduleUsageScan: () => {} }))
vi.mock('./usage/limits', () => ({ getStoredLimitSnapshot: () => null, recordClaudeRateLimitEvent: () => {} }))
vi.mock('./cost-ledger', () => ({ hasEntry: () => true, recordEntry: () => {}, getAgentTurnCount: () => 0 }))
vi.mock('./pricing', () => ({
  calculateCost: () => 0,
  calculateCostBreakdown: () => ({ inputCostUsd: 0, outputCostUsd: 0, cacheReadCostUsd: 0, cacheCreationCostUsd: 0 }),
}))
vi.mock('./sessions', () => ({ readSession: async () => ({ events: [{ role: 'assistant', content: [{ type: 'text', text: 'Changed the parser' }] }] }), truncateSessionJsonl: vi.fn(), restoreSessionJsonl: vi.fn() }))
vi.mock('./invocables', () => ({ prepareInput: async (_p: unknown, _h: string, text: string) => text }))
vi.mock('./input-queue-db', () => ({
  queuePersistence: {
    loadAll: () => [...h.rows.values()],
    insert: (row: { id: string }) => { h.rows.set(row.id, row) },
    updateText: (id: string, text: string) => { const row = h.rows.get(id) as { text: string } | undefined; if (row) row.text = text },
    updatePosition: (id: string, position: number) => { const row = h.rows.get(id) as { position: number } | undefined; if (row) row.position = position },
    updateMaxAccess: (id: string, maxAccess: string | null) => { const row = h.rows.get(id) as { maxAccess: string | null } | undefined; if (row) row.maxAccess = maxAccess },
    delete: (id: string) => { h.rows.delete(id) },
  },
}))
vi.mock('./session-registry', () => ({
  soloRole: (id: string) => [...h.agents.values()].find(a =>
    a.sessionLocalId === id && (a.handoff as { solo?: boolean })?.solo),
  changeRoleTarget: (agent: { localId: string }, target: object) => {
    Object.assign(h.agents.get(agent.localId)!, target, { status: 'idle' })
  },
  changeSoloTarget: (id: string, target: object, native: object) => {
    Object.assign(h.sessions.get(id)!, target, { status: 'idle' })
    Object.assign(h.agents.get(id)!, target, native, { status: 'idle' })
  },
  setSessionRegisteredNotifier: () => {},
  setSessionDeletedNotifier: () => {},
  registerSession: (s: { localId: string }) => { h.sessions.set(s.localId, { ...s }) },
  updateSession: (id: string, patch: object) => { const s = h.sessions.get(id); if (s) Object.assign(s, patch) },
  getSession: (id: string) => h.sessions.get(id) ?? null,
  getSessionBySdkId: () => undefined,
  registerAgent: (a: { localId: string }) => { h.agents.set(a.localId, { ...a }) },
  updateAgent: (id: string, patch: object) => { const a = h.agents.get(id); if (a) Object.assign(a, patch) },
  getAgent: (id: string) => h.agents.get(id) ?? null,
  listAgentsBySession: (id: string) => [...h.agents.values()].filter((a) => a['sessionLocalId'] === id),
  computeSessionStatus: () => 'idle',
  launchResponseLanguage: (requested?: string) => requested && requested !== 'app' ? requested : h.language,
}))

vi.mock('./harness/configuration', () => ({ resolveHarnessEnvironment: async () => ({ CODEX_HOME: '/configured' }) }))
vi.mock('./terminal', () => ({ spawnPty: vi.fn() }))
import { spawnPty } from './terminal'
import { resumeInChat, resumeInTerminal, terminalOwners } from './session-terminal'
import { homedir } from 'node:os'

import { resumeSession, terminateSession, previewContext, setResponseLanguage, setTeamResolver, setModel, listUsageLimitHolds, dismissSessionError, interruptSession, listActiveSessions, listQueued, removeQueued, sendInput, sendQueuedNow, setPermissionMode, steerInput, steerQueued, startSession, updateQueued, getActiveSession, hasActiveTurn, workingSessions, broadcastStatus } from './agent'
import { approvalBroker } from './approvals'
import { subscribe as subscribeRuntimeEvents } from './runtime/events'
import { withAccessCeiling } from './access-ceiling'
import { forwardRuntimeEvent } from './runtime-event-forwarding'

subscribeRuntimeEvents((event) => forwardRuntimeEvent(event, 'local'))

/** A harness whose turns the test ends by hand. `next-turn` reads one queued
 *  message per turn (Codex/ACP/OpenCode); `next-step` drains the queue eagerly
 *  like the Agent SDK and reports consumption through command_lifecycle. */
class FakeHarness {
  id = 'fake'
  getPermissionModes?: () => Promise<Array<{ value: string; label: string; isDefault?: boolean }>>
  async probeAvailability() { return { available: true } }
  readonly capabilities: { inputDelivery: 'next-step' | 'next-turn' }
  readonly received: string[] = []
  readonly cancelled: string[] = []
  readonly systemPrompts: Array<string | undefined> = []
  readonly mcpServers: string[][] = []
  private emit: ((event: Event | null) => void) | null = null
  private backlog: Array<Event | null> = []
  private cliQueue: Msg[] = []

  constructor(inputDelivery: 'next-step' | 'next-turn') {
    this.capabilities = { inputDelivery }
  }

  push(event: Event | null) {
    if (this.emit) { const fn = this.emit; this.emit = null; fn(event) } else this.backlog.push(event)
  }

  private next(): Promise<Event | null> {
    if (this.backlog.length) return Promise.resolve(this.backlog.shift()!)
    return new Promise((resolve) => { this.emit = resolve })
  }

  endTurn() { this.push({ type: 'result', subtype: 'success', result: 'ok' }) }

  /** next-step only: the CLI injects everything it holds at the next step. */
  step() {
    for (const msg of this.cliQueue.splice(0)) {
      this.received.push(String(msg.message.content))
      this.push({ type: 'command_lifecycle', state: 'started', command_uuid: msg.uuid })
    }
  }

  runSession(_prompt: string, options: { messageQueue: AsyncIterable<Msg>; inputControl: { cancelQueued?: (uuid: string) => Promise<boolean> }; systemPrompt?: string; mcpServers?: Record<string, unknown> }) {
    const self = this
    this.systemPrompts.push(options.systemPrompt)
    this.mcpServers.push(Object.keys(options.mcpServers ?? {}))
    const iterator = options.messageQueue[Symbol.asyncIterator]()
    if (this.capabilities.inputDelivery === 'next-step') {
      options.inputControl.cancelQueued = async (uuid) => {
        const index = self.cliQueue.findIndex((m) => m.uuid === uuid)
        if (index < 0) return false
        self.cliQueue.splice(index, 1)
        self.cancelled.push(uuid)
        return true
      }
    }
    return (async function* () {
      const first = await iterator.next()
      if (first.done) return
      self.received.push(String(first.value.message.content))
      yield { type: 'system', subtype: 'init', session_id: 'sdk-1' }
      if (self.capabilities.inputDelivery === 'next-step') {
        void (async () => {
          for (;;) {
            const next = await iterator.next()
            if (next.done) return
            self.cliQueue.push(next.value)
          }
        })()
        for (;;) {
          const event = await self.next()
          if (!event) return
          yield event
          if (event['type'] === 'result' && self.cliQueue.length) self.step()
        }
      }
      for (;;) {
        const event = await self.next()
        if (!event) return
        yield event
        if (event['type'] === 'result') {
          const next = await iterator.next()
          if (next.done) return
          self.received.push(String(next.value.message.content))
        }
      }
    })()
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function userEvents(): string[] {
  return h.sent
    .filter((s) => s.channel === 'session:event')
    .map((s) => (s.payload as { message: Msg }).message)
    .filter((m) => m.type === 'user')
    .map((m) => String(m.message.content))
}

async function start(delivery: 'next-step' | 'next-turn', id: string) {
  const harness = new FakeHarness(delivery)
  h.harness = harness
  await startSession({ localId: id, projectPath: '/tmp/project', initialPrompt: 'first' } as never)
  await flush()
  return harness
}

beforeEach(() => {
  h.assignments.length = 0
  h.sent.length = 0
  h.rows.clear()
  h.language = 'none'
  h.orchestrationEnabled = false
  h.mcpServers = []
})

describe('external MCP servers', () => {
  const server = { id: 'm1', name: 'Blender MCP', type: 'stdio', command: 'server', enabledByDefault: true }

  it('reach new and resumed chats without being picked', async () => {
    h.mcpServers = [server, { ...server, id: 'm2', name: 'off', enabledByDefault: false }]
    const first = await start('next-turn', 'mcp-chat')
    expect(first.mcpServers).toEqual([['Blender_MCP']])
    await terminateSession('mcp-chat')

    const resumed = new FakeHarness('next-turn')
    h.harness = resumed
    h.mcpServers = [{ ...server, name: 'renamed' }]
    await resumeSession('mcp-chat')
    expect(resumed.mcpServers).toEqual([['renamed']])
    await terminateSession('mcp-chat')
  })

  it('yield to an explicit choice of none', async () => {
    h.mcpServers = [server]
    const harness = new FakeHarness('next-turn')
    h.harness = harness
    await startSession({ localId: 'mcp-none', projectPath: '/tmp/project', initialPrompt: 'first' } as never, { additionalMcpServers: {} })
    expect(harness.mcpServers).toEqual([[]])
    await terminateSession('mcp-none')
  })
})

describe('session orchestration routing', () => {
  it.each([
    { enabled: true, parentSessionId: undefined, expectsGuidance: true },
    { enabled: false, parentSessionId: undefined, expectsGuidance: false },
    { enabled: true, parentSessionId: 'parent-chat', expectsGuidance: false },
  ])('guides Codex to grouped assignments only for eligible chats ($enabled, $parentSessionId)', async ({ enabled, parentSessionId, expectsGuidance }) => {
    h.orchestrationEnabled = enabled
    const harness = new FakeHarness('next-turn')
    h.harness = harness
    const prompt = 'Review the architecture and setup documentation in this workspace.'
    await startSession(
      { projectPath: '/tmp/project', initialPrompt: prompt, harnessId: 'codex' },
      { parentSessionId, mcpServer: createSdkMcpServer({ name: 'agentkeeper', tools: [] }) },
    )
    await flush()

    expect(harness.systemPrompts[0]).toContain('You are running inside AgentKeeper')
    expect(harness.systemPrompts[0]?.includes('assign_sessions')).toBe(expectsGuidance)
    if (expectsGuidance) {
      expect(harness.systemPrompts[0]).toContain('assign_sessions as the default')
      expect(harness.systemPrompts[0]).toContain('start a named assignment for each area')
      expect(harness.systemPrompts[0]).toContain('collect assignment_results')
      expect(harness.systemPrompts[0]).toContain('including read-only restrictions')
      expect(harness.systemPrompts[0]).toContain('native workers do not create grouped child chats')
    }
    expect(harness.received).toEqual([prompt])
  })
})

describe('queued input on a next-turn harness', () => {
  it('keeps mid-run messages out of the transcript until the next turn consumes them', async () => {
    const harness = await start('next-turn', 'nt-1')
    await sendInput('nt-1', 'second')
    await sendInput('nt-1', 'third')

    expect(userEvents()).toEqual(['first'])
    expect(listQueued('nt-1').map((m) => [m.text, m.state])).toEqual([['second', 'pending'], ['third', 'pending']])

    harness.endTurn()
    await flush()
    expect(harness.received).toEqual(['first', 'second'])
    expect(userEvents()).toEqual(['first', 'second'])
    expect(listQueued('nt-1').map((m) => m.text)).toEqual(['third'])
    expect(getActiveSession('nt-1')?.input.isClosed).toBe(false)
  })

  it('steers by replacing the active turn and keeps older follow-ups behind it', async () => {
    const harness = await start('next-turn', 'nt-steer')
    await sendInput('nt-steer', 'queued follow-up')
    await steerInput('nt-steer', 'change direction')
    await flush()

    expect(harness.received).toEqual(['first', 'change direction'])
    expect(userEvents()).toEqual(['first', 'change direction'])
    expect(listQueued('nt-steer').map((m) => [m.text, m.state])).toEqual([
      ['queued follow-up', 'pending'],
    ])

    harness.endTurn()
    await flush()
    expect(harness.received).toEqual(['first', 'change direction', 'queued follow-up'])
  })

  it('promotes a selected queued follow-up into the steering turn', async () => {
    const harness = await start('next-turn', 'nt-promote')
    await sendInput('nt-promote', 'older follow-up')
    await sendInput('nt-promote', 'steer with this')
    const selected = listQueued('nt-promote')[1]!

    await expect(steerQueued(selected.id)).resolves.toBe('nt-promote')
    await flush()

    expect(harness.received).toEqual(['first', 'steer with this'])
    expect(listQueued('nt-promote').map((message) => message.text)).toEqual(['older follow-up'])
    harness.endTurn()
    await flush()
    expect(harness.received).toEqual(['first', 'steer with this', 'older follow-up'])
  })

  it('edits and removes buffered messages, and refuses once delivered', async () => {
    const harness = await start('next-turn', 'nt-2')
    await sendInput('nt-2', 'a')
    await sendInput('nt-2', 'b')
    const [a, b] = listQueued('nt-2')
    await updateQueued(b!.id, 'b edited')
    await removeQueued(a!.id)
    expect(listQueued('nt-2').map((m) => m.text)).toEqual(['b edited'])
    expect([...h.rows.values()].map((r) => (r as { text: string }).text)).toEqual(['b edited'])

    harness.endTurn()
    await flush()
    expect(harness.received).toEqual(['first', 'b edited'])
    await expect(removeQueued(b!.id)).rejects.toThrow('already received')
  })
})

describe('queue updates for the mobile companion', () => {
  it('pushes each agent queue change as a typed queue message', async () => {
    const pushes: Array<{ sessionId: string; event: { type?: string; messages?: Array<{ text: string }> } }> = []
    const stopPushes = subscribeRuntimeEvents((e) => { if (e.topic === 'mobile.push') pushes.push({ sessionId: e.payload.sessionId, event: e.payload.event as never }) })
    try {
      await start('next-turn', 'mq-1')
      await sendInput('mq-1', 'queued')
      const [entry] = listQueued('mq-1')
      await removeQueued(entry!.id)

      const queuePushes = pushes.filter((p) => p.event.type === 'queue')
      expect(queuePushes.every((p) => p.sessionId === 'mq-1')).toBe(true)
      const texts = queuePushes.map((p) => p.event.messages!.map((m) => m.text))
      expect(texts[0]).toEqual(['queued'])
      expect(texts.at(-1)).toEqual([])
    } finally {
      stopPushes()
    }
  })
})

describe('usage-limit updates for the mobile companion', () => {
  it('pushes hold changes as typed usage-limit messages', () => {
    const pushes: Array<{ sessionId: string; event: Record<string, unknown> }> = []
    const stopPushes = subscribeRuntimeEvents((e) => { if (e.topic === 'mobile.push') pushes.push({ sessionId: e.payload.sessionId, event: e.payload.event as never }) })
    try {
      const hold = { sessionId: 's-1', agentLocalId: 'a-1', resetsAt: 1000, windowLabel: '5-hour', autoContinue: false, nextAttemptAt: null }
      broadcastStatus({ sessionId: 's-1', agentLocalId: 'a-1', status: 'idle' })
      broadcastStatus({ sessionId: 's-1', agentLocalId: 'a-1', usageLimit: hold })
      broadcastStatus({ sessionId: 's-1', agentLocalId: 'a-1', usageLimit: null })

      expect(pushes.filter((p) => p.event['type'] === 'usage-limit')).toEqual([
        { sessionId: 's-1', event: { type: 'usage-limit', sessionId: 's-1', agentLocalId: 'a-1', hold } },
        { sessionId: 's-1', event: { type: 'usage-limit', sessionId: 's-1', agentLocalId: 'a-1', hold: null } },
      ])
    } finally {
      stopPushes()
    }
  })
})

describe('status updates for the mobile companion', () => {
  it('pushes agent status, errors and titles as typed status messages', () => {
    const pushes: Array<{ sessionId: string; event: Record<string, unknown> }> = []
    const stopPushes = subscribeRuntimeEvents((e) => { if (e.topic === 'mobile.push') pushes.push({ sessionId: e.payload.sessionId, event: e.payload.event as never }) })
    try {
      broadcastStatus({ sessionId: 's-2', agentLocalId: 'a-2', status: 'error', error: 'boom' })
      broadcastStatus({ sessionId: 's-2', title: 'Fix the build' })
      broadcastStatus({ sessionId: 's-2', agentLocalId: 'a-2', usageLimit: null })

      expect(pushes.filter((p) => p.event['type'] === 'status')).toEqual([
        { sessionId: 's-2', event: { type: 'status', sessionId: 's-2', agentLocalId: 'a-2', status: 'error', error: 'boom', title: null } },
        { sessionId: 's-2', event: { type: 'status', sessionId: 's-2', agentLocalId: null, status: null, error: null, title: 'Fix the build' } },
      ])
    } finally {
      stopPushes()
    }
  })
})

describe('queued input on a next-step harness', () => {
  it('steers through the active harness without interrupting it', async () => {
    const harness = await start('next-step', 'ns-steer')
    const activeBefore = getActiveSession('ns-steer')
    await steerInput('ns-steer', 'change direction')
    await flush()

    expect(getActiveSession('ns-steer')).toBe(activeBefore)
    expect(listQueued('ns-steer').map((m) => m.text)).toEqual(['change direction'])
    harness.step()
    await flush()
    expect(harness.received).toEqual(['first', 'change direction'])
  })

  it('promotes any queued message ahead of other next-step input', async () => {
    const harness = await start('next-step', 'ns-promote')
    await sendInput('ns-promote', 'one')
    await sendInput('ns-promote', 'two')
    await sendInput('ns-promote', 'three')
    await flush()
    const selected = listQueued('ns-promote')[1]!

    await expect(steerQueued(selected.id)).resolves.toBe('ns-promote')
    await flush()

    expect(listQueued('ns-promote').map((message) => message.text)).toEqual(['two', 'one', 'three'])
    harness.step()
    await flush()
    expect(harness.received).toEqual(['first', 'two', 'one', 'three'])
  })

  it('applies an edit or removal made while the message is still being prepared', async () => {
    const harness = await start('next-step', 'ns-0')
    const editing = sendInput('ns-0', 'draft')
    const removing = sendInput('ns-0', 'gone')
    const [draft, gone] = listQueued('ns-0')
    await updateQueued(draft!.id, 'final')
    await removeQueued(gone!.id)
    await Promise.all([editing, removing])
    harness.step()
    await flush()
    expect(harness.received).toEqual(['first', 'final'])
    expect(userEvents()).toEqual(['first', 'final'])
  })

  it('delivers at the next step, not when the SDK takes it off the queue', async () => {
    const harness = await start('next-step', 'ns-1')
    await sendInput('ns-1', 'steer')
    await flush()
    expect(userEvents()).toEqual(['first'])
    expect(listQueued('ns-1')).toHaveLength(1)

    harness.step()
    await flush()
    expect(userEvents()).toEqual(['first', 'steer'])
    expect(listQueued('ns-1')).toHaveLength(0)
  })

  it('cancels through the harness and re-pushes later messages to keep order on edit', async () => {
    const harness = await start('next-step', 'ns-2')
    await sendInput('ns-2', 'one')
    await sendInput('ns-2', 'two')
    await sendInput('ns-2', 'three')
    await flush()
    const [one, two] = listQueued('ns-2')

    await removeQueued(two!.id)
    await updateQueued(one!.id, 'one edited')
    await flush()
    expect(listQueued('ns-2').map((m) => m.text)).toEqual(['one edited', 'three'])

    harness.step()
    await flush()
    expect(harness.received).toEqual(['first', 'one edited', 'three'])
    expect(userEvents()).toEqual(['first', 'one edited', 'three'])
  })

  it('keeps the stream open past a result while the CLI still holds queued input', async () => {
    const harness = await start('next-step', 'ns-3')
    await sendInput('ns-3', 'after')
    await flush()
    harness.endTurn()
    await flush()
    expect(getActiveSession('ns-3')?.input.isClosed).toBe(false)
    expect(userEvents()).toEqual(['first', 'after'])
  })
})

describe('orphaned background task on resume', () => {
  const resultEvents = () =>
    h.sent.filter((s) => s.channel === 'session:event' && (s.payload as { message: Event }).message['type'] === 'result')

  it('ignores the empty notification result the CLI emits before the user turn', async () => {
    const harness = await start('next-step', 'orphan-1')
    harness.push({ type: 'system', subtype: 'task_notification' })
    harness.push({ type: 'result', subtype: 'success', result: '', num_turns: 0, origin: { kind: 'task-notification' } })
    await flush()
    const session = getActiveSession('orphan-1')!
    expect(session.input.isClosed).toBe(false)
    expect(session.status).toBe('running')
    expect(resultEvents()).toHaveLength(0)

    harness.push({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } })
    harness.endTurn()
    await flush()
    expect(session.input.isClosed).toBe(true)
    expect(resultEvents()).toHaveLength(1)
  })

  it('still ends a background-park notification turn that produced output', async () => {
    const harness = await start('next-step', 'orphan-2')
    harness.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'bg-1' }] })
    harness.endTurn()
    await flush()
    expect(getActiveSession('orphan-2')!.backgroundParked).toBe(true)
    expect(workingSessions().has('orphan-2')).toBe(true)
    expect(hasActiveTurn()).toBe(true)
    harness.push({ type: 'system', subtype: 'task_notification' })
    harness.push({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'task done' }] } })
    harness.push({ type: 'result', subtype: 'success', result: 'task done', num_turns: 1, origin: { kind: 'task-notification' } })
    await flush()
    expect(resultEvents()).toHaveLength(2)
  })

  it('ends the turn on a notification result that ran a model turn', async () => {
    const harness = await start('next-step', 'orphan-3')
    const session = getActiveSession('orphan-3')!
    harness.push({ type: 'result', subtype: 'success', result: '', num_turns: 1, origin: { kind: 'task-notification' } })
    await flush()
    expect(session.input.isClosed).toBe(true)
    expect(resultEvents()).toHaveLength(1)
  })
})

it('does not count an agent as active while it waits for an approval or another agent', async () => {
  const harness = await start('next-turn', 'approval-1')
  const session = getActiveSession('approval-1')!
  const others = listActiveSessions().map((s) => s.agentLocalId).filter((id) => id !== 'approval-1')
  const pending = vi.spyOn(approvalBroker, 'listPending')
  const waiting = (ids: string[]) => pending.mockReturnValue(ids.map((agentLocalId) => ({ agentLocalId })) as never)
  waiting(others)
  expect(hasActiveTurn()).toBe(true)
  session.status = 'blocked'
  expect(hasActiveTurn()).toBe(false)
  session.status = 'running'
  waiting([...others, 'approval-1'])
  expect(hasActiveTurn()).toBe(false)
  pending.mockRestore()
  harness.endTurn()
  await flush()
})

describe('preparation failures', () => {
  it('drops an entry whose message cannot be prepared instead of leaving it pending', async () => {
    const harness = await start('next-step', 'fail-1')
    // A malformed attachment is the realistic way preparation throws.
    await expect(sendInput('fail-1', 'with file', [{ name: 'broken' } as never])).rejects.toThrow()
    expect(listQueued('fail-1')).toEqual([])
    expect(h.rows.size).toBe(0)
    harness.endTurn()
    await flush()
    expect(getActiveSession('fail-1')).toBeNull()
  })
})

describe('interrupt and restart', () => {
  it('stops delegated workers with their parent and preserves completed results', async () => {
    await start('next-turn', 'parent-stop')
    await start('next-turn', 'child-stop')
    h.assignments.push(
      { id: 'running-job', parentSessionId: 'parent-stop', workerSessionId: 'child-stop', status: 'running' },
      { id: 'finished-job', parentSessionId: 'parent-stop', workerSessionId: 'finished-child', status: 'completed' },
    )
    await interruptSession('parent-stop')
    expect(h.assignments.map(entry => entry.status)).toEqual(['interrupted', 'completed'])
    expect(getActiveSession('child-stop')?.interrupted ?? true).toBe(true)
    await flush()
  })

  it('holds undelivered messages on interrupt and sends them ahead of the next message', async () => {
    await start('next-turn', 'int-1')
    await sendInput('int-1', 'queued')
    await interruptSession('int-1')
    await flush()
    expect(listQueued('int-1').map((m) => [m.text, m.state])).toEqual([['queued', 'held']])

    const resumed = new FakeHarness('next-turn')
    h.harness = resumed
    await sendInput('int-1', 'new')
    await flush()
    expect(resumed.received).toEqual(['queued'])
    expect(listQueued('int-1').map((m) => m.text)).toEqual(['new'])
    resumed.endTurn()
    await flush()
    expect(resumed.received).toEqual(['queued', 'new'])
    expect(userEvents().slice(-2)).toEqual(['queued', 'new'])
  })

  it('delivers held messages that open a fresh next-step session without waiting for lifecycle', async () => {
    await start('next-step', 'int-2')
    await sendInput('int-2', 'kept')
    await flush()
    await interruptSession('int-2')
    await flush()
    expect(listQueued('int-2').map((m) => m.state)).toEqual(['held'])

    const resumed = new FakeHarness('next-step')
    h.harness = resumed
    await sendInput('int-2', 'follow-up')
    await flush()
    expect(userEvents().slice(-1)).toEqual(['kept'])
    resumed.step()
    await flush()
    expect(resumed.received).toEqual(['kept', 'follow-up'])
    expect(userEvents().slice(-2)).toEqual(['kept', 'follow-up'])
    expect(listQueued('int-2')).toEqual([])
  })

  it('keeps a message held when Stop lands while it is being prepared', async () => {
    await start('next-turn', 'int-3')
    const sending = sendInput('int-3', 'mid-prepare')
    await interruptSession('int-3')
    const resumed = new FakeHarness('next-turn')
    h.harness = resumed
    await sending
    await flush()
    expect(listQueued('int-3').map((m) => [m.text, m.state])).toEqual([['mid-prepare', 'held']])
    expect(resumed.received).toEqual([])
  })

  it('resumes instead of queuing into a closed input (turn-end race)', async () => {
    const harness = await start('next-turn', 'race-1')
    const stale = getActiveSession('race-1')!
    stale.input.close()
    expect(getActiveSession('race-1')).toBe(stale)

    const resumed = new FakeHarness('next-turn')
    h.harness = resumed
    await sendInput('race-1', 'after race')
    await flush()
    expect(resumed.received).toEqual(['after race'])
    expect(listQueued('race-1')).toHaveLength(0)
    harness.push(null)
  })
})

describe('switching execution targets', () => {
  it('waits for the next message, starts a new thread and preserves the parent session', async () => {
    const id = 'transfer-idle'
    const source = await start('next-turn', id)
    expect(await setModel(id, 'new-model', 'other')).toMatchObject({ ok: false, reason: 'session-running' })
    source.endTurn()
    await flush()
    const target = new FakeHarness('next-turn')
    const runs = vi.spyOn(target, 'runSession')
    h.harness = target
    expect(await setModel(id, 'new-model', 'other')).toEqual({ ok: true })
    expect(h.agents.get(id)).toMatchObject({
      sdkSessionId: null, harnessId: 'other', transcriptHistory: [{ harnessId: 'fake', sdkSessionId: 'sdk-1' }],
    })
    expect(runs).not.toHaveBeenCalled()
    await sendInput(id, 'next request')
    await flush()
    expect(runs.mock.calls[0]?.[1]).not.toHaveProperty('resume')
    expect(target.received[0]).toContain('Changed the parser')
    expect(target.received[0]).toMatch(/next request$/)
    expect(userEvents()).toEqual(['first', 'next request'])
    target.endTurn()
    await flush()
    await sendInput(id, 'follow up')
    await flush()
    expect(runs.mock.calls[1]?.[1]).toMatchObject({ resume: 'sdk-1', model: 'new-model' })
    expect(target.received[1]).toBe('follow up')
    target.endTurn()
    await flush()
    h.harness = source
    expect(await setModel(id, 'original-model', 'fake')).toEqual({ ok: true })
    expect(h.agents.get(id)).toMatchObject({
      sdkSessionId: null, harnessId: 'fake', transcriptHistory: [
        { harnessId: 'fake', sdkSessionId: 'sdk-1' },
        { harnessId: 'other', sdkSessionId: 'sdk-1' },
      ],
    })
  })

  it('pauses peers for solo work and restores the selected role on a team harness', async () => {
    const id = 'handoff-role'
    const sessionId = 'handoff-team'
    h.sessions.set(sessionId, { localId: sessionId, initialPrompt: 'team', agencyId: 'team', harnessId: 'fake' })
    for (const localId of [id, 'handoff-peer']) {
      h.agents.set(localId, { localId, sessionLocalId: sessionId, sdkSessionId: 'old-' + localId,
        status: 'idle', initialPrompt: 'role task', roleId: 'dev', harnessId: 'fake' })
    }
    const restart = { systemPromptAppend: 'Team instructions', harnessId: 'fake', model: undefined, effort: undefined }
    setTeamResolver({ ensureRoleRuntime: async () => {}, roleRuntime: () => ({ restart, busy: false }) })
    async function switchRole(harness: string) {
      const p = await previewContext(id, harness, 'model')
      return setModel(id, 'model', harness, { ...p.notes, revision: p.revision })
    }
    const solo = new FakeHarness('next-turn')
    const soloRuns = vi.spyOn(solo, 'runSession')
    h.harness = solo
    expect(await switchRole('codex')).toEqual({ ok: true })
    await expect(sendInput('handoff-peer', 'peer')).rejects.toThrow(/paused/)
    await sendInput(id, 'solo work')
    await flush()
    expect(soloRuns.mock.calls[0]?.[1].systemPrompt).not.toContain('Team instructions')
    expect(solo.received[0]).toMatch(/solo work$/)
    solo.endTurn()
    await flush()
    const coordinated = new FakeHarness('next-turn')
    const runs = vi.spyOn(coordinated, 'runSession')
    h.harness = coordinated
    expect(await switchRole('opencode')).toEqual({ ok: true })
    await sendInput(id, 'return to team')
    await flush()
    expect(runs.mock.calls[0]?.[1]).toMatchObject({ systemPrompt: expect.stringContaining('Team instructions'), disallowedTools: ['Agent'] })
    expect(h.sessions.get(sessionId)?.harnessId).toBe('fake')
    coordinated.endTurn()
    await flush()
  })

  it('serializes competing selections during asynchronous discovery', async () => {
    const id = 'switch-race'
    const source = await start('next-turn', id)
    source.endTurn()
    await flush()
    const outcomes = await Promise.all([setModel(id, 'one', 'codex'), setModel(id, 'two', 'cursor')])
    expect(outcomes.filter(result => result.ok)).toHaveLength(1)
    expect(h.agents.get(id)?.transcriptHistory).toHaveLength(1)
  })

  it('continues from progress instead of reissuing a completed action', async () => {
    const id = 'transfer-progress'
    const source = await start('next-turn', id)
    source.push({ type: 'assistant', message: { content: [{ type: 'text', text: 'Changed the parser' }] } })
    source.push({ type: 'result', is_error: true, result: '5-hour limit reached' })
    await flush()
    const target = new FakeHarness('next-turn')
    h.harness = target
    await setModel(id, 'new', 'other')
    await flush()
    expect(target.received[0]).toMatch(/continue the task from where you left off\.$/)
    target.endTurn()
    await flush()
  })

  it('retains one request on a weekly limit before native init and a failed destination launch', async () => {
    const id = 'early-limit'
    const source = new FakeHarness('next-turn')
    h.harness = source
    vi.spyOn(source, 'runSession').mockImplementationOnce(() => (async function* () {
      throw new Error('weekly limit reached')
    })())
    await startSession({ localId: id, projectPath: '/tmp/project', initialPrompt: 'first' } as never)
    await flush()
    expect(h.agents.get(id)?.transcriptHistory).toEqual([])
    expect(listUsageLimitHolds().some(hold => hold.agentLocalId === id)).toBe(true)
    const broken = new FakeHarness('next-turn')
    h.harness = broken
    vi.spyOn(broken, 'runSession').mockImplementationOnce(() => { throw new Error('spawn failed') })
    await expect(setModel(id, 'new', 'broken')).rejects.toThrow('spawn failed')
    expect(listUsageLimitHolds().some(hold => hold.agentLocalId === id)).toBe(true)
    const target = new FakeHarness('next-turn')
    h.harness = target
    await setModel(id, 'other', 'other')
    await flush()
    target.endTurn()
    await flush()
    expect(target.received).toHaveLength(1)
    expect(target.received[0]).toMatch(/first$/)
  })

  it('dismisses a usage limit without running the session again', async () => {
    const id = 'dismiss-limit'
    const harness = await start('next-turn', id)
    await sendInput(id, 'queued')
    harness.push({ type: 'result', is_error: true, result: 'usage limit reached' })
    await flush()
    expect(h.agents.get(id)?.status).toBe('error')
    h.sent.length = 0
    dismissSessionError(id)
    await flush()
    expect(listUsageLimitHolds().some(hold => hold.agentLocalId === id)).toBe(false)
    expect(h.agents.get(id)?.status).toBe('suspended')
    expect(h.sessions.get(id)?.status).toBe('idle')
    expect(h.sent.map(s => s.payload)).toContainEqual(expect.objectContaining({ status: 'suspended', errorDismissed: true }))
    expect(harness.received).toEqual(['first'])
    expect(listQueued(id).map(message => message.text)).toEqual(['queued'])
  })

  it('dismisses an error that has no usage limit behind it', () => {
    const id = 'dismiss-error'
    h.sessions.set(id, { localId: id, status: 'error' })
    h.agents.set(id, { localId: id, sessionLocalId: id, status: 'error' })
    dismissSessionError(id)
    expect(h.agents.get(id)?.status).toBe('suspended')
    expect(h.sessions.get(id)?.status).toBe('idle')
  })

  it('clears a saved session error that none of its agents has', () => {
    const id = 'dismiss-stale'
    h.sessions.set(id, { localId: id, status: 'error' })
    h.agents.set(id, { localId: id, sessionLocalId: id, status: 'suspended' })
    dismissSessionError(id)
    expect(h.sessions.get(id)?.status).toBe('idle')
    expect(h.sent.map(s => s.payload)).toContainEqual(expect.objectContaining({ status: 'idle', errorDismissed: true }))
  })

  it('clears the error when a session waiting on a usage limit is stopped', async () => {
    const id = 'stop-limit'
    const harness = await start('next-turn', id)
    harness.push({ type: 'result', is_error: true, result: 'usage limit reached' })
    await flush()
    await interruptSession(id)
    expect(listUsageLimitHolds().some(hold => hold.agentLocalId === id)).toBe(false)
    expect(h.agents.get(id)?.status).toBe('suspended')
  })

  it('continues a limited turn once on the new harness, ahead of queued messages', async () => {
    const id = 'transfer-limit'
    const source = await start('next-turn', id)
    await sendInput(id, 'queued')
    source.push({ type: 'result', is_error: true, result: 'usage limit reached' })
    await flush()
    vi.spyOn(source, 'probeAvailability').mockResolvedValueOnce({ available: false })
    expect(await setModel(id, 'new-model', 'unavailable')).toMatchObject({ ok: false })
    expect(h.agents.get(id)).toMatchObject({ sdkSessionId: 'sdk-1', harnessId: 'fake' })
    expect(listUsageLimitHolds().some(hold => hold.agentLocalId === id)).toBe(true)
    const target = new FakeHarness('next-turn')
    h.harness = target
    expect(await setModel(id, 'new-model', 'other')).toEqual({ ok: true })
    await flush()
    expect(listUsageLimitHolds().some(hold => hold.agentLocalId === id)).toBe(false)
    expect(target.received).toHaveLength(1)
    expect(target.received[0]).toMatch(/first$/)
    target.endTurn()
    await flush()
    expect(target.received[1]).toBe('queued')
    expect(userEvents()).toEqual(['first', 'queued'])
    target.endTurn()
    await flush()
  })
})

describe('session reply language', () => {
  it('stores the launch default and names the variant in the system prompt', async () => {
    h.language = 'es-419'
    const harness = await start('next-turn', 'lang-default')
    expect(h.sessions.get('lang-default')?.['responseLanguage']).toBe('es-419')
    expect(harness.systemPrompts[0]).toContain('Reply to the user in Latin American Spanish unless they ask for another language.')
  })

  it('uses an explicit launch choice over the default', async () => {
    h.language = 'en'
    const harness = new FakeHarness('next-turn')
    h.harness = harness
    await startSession({ localId: 'lang-explicit', projectPath: '/tmp/project', initialPrompt: 'first', responseLanguage: 'fr-CA' } as never)
    await flush()
    expect(h.sessions.get('lang-explicit')?.['responseLanguage']).toBe('fr-CA')
    expect(harness.systemPrompts[0]).toContain('Canadian French')
  })

  it('keeps external script guidance when no language is specified', async () => {
    const harness = await start('next-turn', 'lang-none')
    expect(h.sessions.get('lang-none')?.['responseLanguage']).toBe('none')
    expect(harness.systemPrompts[0]).toContain('Installing a skill does not authorize execution')
    expect(harness.systemPrompts[0]).not.toContain('Reply to the user in')
  })

  it('rebuilds a resumed session with its stored language, not the current default', async () => {
    h.language = 'uk'
    await start('next-turn', 'lang-resume')
    await interruptSession('lang-resume')
    await flush()
    h.language = 'ru'
    const resumed = new FakeHarness('next-turn')
    h.harness = resumed
    await sendInput('lang-resume', 'again')
    await flush()
    expect(resumed.systemPrompts[0]).toContain('Reply to the user in Ukrainian')
  })

  it('sends a mid-session change with the next turn and keeps it out of the transcript', async () => {
    const harness = await start('next-turn', 'lang-change')
    setResponseLanguage('lang-change', 'en-GB')
    expect(h.sessions.get('lang-change')?.['responseLanguage']).toBe('en-GB')
    await sendInput('lang-change', 'second')
    harness.endTurn()
    await flush()
    expect(harness.received[1]).toMatch(/^<agentkeeper-session-note>\n.*British English[\s\S]*<\/agentkeeper-session-note>\n\nsecond$/)
    expect(userEvents()).toEqual(['first', 'second'])

    await sendInput('lang-change', 'third')
    harness.endTurn()
    await flush()
    expect(harness.received[2]).toBe('third')
  })

  it('holds the note back from a slash command', async () => {
    const harness = await start('next-turn', 'lang-slash')
    setResponseLanguage('lang-slash', 'ru')
    await sendInput('lang-slash', '/compact')
    harness.endTurn()
    await flush()
    expect(harness.received[1]).toBe('/compact')
    await sendInput('lang-slash', 'next')
    harness.endTurn()
    await flush()
    expect(harness.received[2]).toContain('Reply to the user in Russian')
  })
})


describe('lead result delivery', () => {
  it('waits for the user turn and delivers four worker outcomes together', async () => {
    h.orchestrationEnabled = true
    const harness = await start('next-turn', 'lead-results')
    for (let i = 0; i < 4; i++) {
      h.assignments.push({ id: `result-${i}`, parentSessionId: 'lead-results', workerSessionId: `worker-${i}`, status: i === 1 ? 'blocked' : 'completed', delivery: 'pending', result: `evidence-${i}` })
      h.resultListener('lead-results')
    }
    await new Promise(resolve => setTimeout(resolve, 80))
    expect(harness.received).toEqual(['first'])
    await sendInput('lead-results', 'answer my question first')
    harness.push({ type: 'result', subtype: 'success' })
    await flush()
    expect(harness.received).toEqual(['first', 'answer my question first'])
    harness.push({ type: 'result', subtype: 'success' })
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(harness.received).toHaveLength(3)
    for (let i = 0; i < 4; i++) expect(harness.received[2]).toContain(`evidence-${i}`)
    expect(h.assignments.every(entry => entry.delivery === 'dispatched')).toBe(true)
    await interruptSession('lead-results')
  })

  it('does not wake a stopped parent when a worker result arrives', async () => {
    h.orchestrationEnabled = true
    const harness = await start('next-turn', 'lead-stopped')
    h.assignments.push({ id: 'stopped-result', parentSessionId: 'lead-stopped', workerSessionId: 'worker-stopped', status: 'completed', delivery: 'pending', result: 'saved evidence' })
    h.resultListener('lead-stopped')
    await interruptSession('lead-stopped')
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(harness.received).toEqual(['first'])
    expect(h.assignments[0]?.delivery).toBe('suppressed')
  })
})

describe('native terminal continuity', () => {
  const native = '01957a2c-730a-7000-a546-e3481eea0240'
  function setup(id: string, harnessId = 'codex') {
    h.harness = Object.assign(new FakeHarness('next-turn'), { maintenance: { binary: () => '/configured/bin' } })
    h.sessions.set(id, { localId: id, projectPath: null, initialPrompt: 'prompt', status: 'inactive', harnessId })
    h.agents.set(id, { localId: id, sessionLocalId: id, isEntryPoint: true, sdkSessionId: native, status: 'inactive', harnessId })
    const kill = vi.fn()
    vi.mocked(spawnPty).mockReturnValue({ id: 'pty', pty: { kill } } as unknown as ReturnType<typeof spawnPty>)
    return kill
  }

  it.each(['codex', 'claude-code'])('sends the first chat message on the reopened %s thread', async harnessId => {
    const id = 'historical-' + harnessId
    setup(id, harnessId)
    const harness = h.harness as FakeHarness
    const run = vi.spyOn(harness, 'runSession')
    await sendInput(id, 'continue here')
    await flush()
    expect(run).toHaveBeenCalledWith('', expect.objectContaining({ resume: native }))
    expect(harness.received).toEqual(['continue here'])
    harness.endTurn()
    await flush()
  })

  it.each([['codex', 'resume'], ['claude-code', '--resume']])('hands off an idle %s runtime', async (harness, arg) => {
    const id = 'handoff-' + harness
    const kill = setup(id, harness)
    await resumeSession(id)
    const live = getActiveSession(id)!
    const starting = resumeInTerminal(id)
    await expect(sendInput(id, 'race')).rejects.toThrow()
    const tab = await starting
    expect(live.abortController.signal.aborted).toBe(true)
    expect(getActiveSession(id)).toBeNull()
    expect(tab).toMatchObject({ id: 'pty', cwd: homedir() })
    expect(terminalOwners()).toEqual([{ ...tab, sessionId: id }])
    const options = vi.mocked(spawnPty).mock.calls[0]![0]
    expect(options).toMatchObject({ file: '/configured/bin', args: [arg, native], cwd: homedir(), env: { CODEX_HOME: '/configured' } })
    await expect(resumeSession(id)).rejects.toThrow()
    await expect(startSession({ projectPath: null, initialPrompt: '', resumeSdkSessionId: native })).rejects.toThrow()
    await expect(resumeInTerminal(id)).rejects.toThrow()
    const stopping = resumeInChat(id)
    expect(kill).toHaveBeenCalledOnce()
    await expect(sendInput(id, 'still closing')).rejects.toThrow()
    options.onExit!(0, undefined)
    await stopping
    expect(terminalOwners()).toEqual([])
    expect(h.agents.get(id)?.sdkSessionId).toBe(native)
    await resumeSession(id)
    await terminateSession(id)
    await flush()
  })

  it('rejects handoff during a chat resume and with a second agent', async () => {
    const id = 'busy-handoff'
    setup(id)
    const starting = resumeSession(id)
    await expect(resumeInTerminal(id)).rejects.toThrow()
    await starting
    h.agents.set('extra', { sessionLocalId: id })
    await expect(resumeInTerminal(id)).rejects.toThrow()
    expect(spawnPty).not.toHaveBeenCalled()
    await terminateSession(id)
    await flush()
  })

  it('releases failed starts and natural exits, but retains ownership on a failed kill', async () => {
    const id = 'natural-exit'
    const kill = setup(id)
    h.sessions.get(id)!.worktreePath = process.cwd()
    vi.mocked(spawnPty).mockImplementationOnce(() => { throw new Error('spawn failed') })
    await expect(resumeInTerminal(id)).rejects.toThrow('spawn failed')
    expect((await resumeInTerminal(id)).cwd).toBe(process.cwd())
    kill.mockImplementationOnce(() => { throw new Error('kill failed') })
    await expect(resumeInChat(id)).rejects.toThrow('kill failed')
    await expect(resumeSession(id)).rejects.toThrow()
    vi.mocked(spawnPty).mock.calls[1]![0].onExit!(1, undefined)
    expect(terminalOwners()).toEqual([])
    await resumeInChat(id)
  })

  it.each([
    [{ parentSessionId: 'parent' }, {}], [{ agencyId: 'agency' }, {}], [{ status: 'running' }, {}],
    [{}, { status: 'blocked' }], [{}, { sdkSessionId: '--help' }], [{}, { sdkSessionId: null }],
    [{}, { harnessId: 'opencode' }], [{}, { isEntryPoint: false }],
  ])('rejects ineligible persisted sessions %j %j', async (session, agent) => {
    setup('invalid')
    Object.assign(h.sessions.get('invalid')!, session)
    Object.assign(h.agents.get('invalid')!, agent)
    await expect(resumeInTerminal('invalid')).rejects.toThrow()
    expect(spawnPty).not.toHaveBeenCalled()
  })
})

describe('callers with an access ceiling', () => {
  const refused = expect.objectContaining({ status: 403 })
  const device = <T,>(run: () => T) => withAccessCeiling('ask', run)

  async function launch(id: string, permissionMode?: string, extra: object = {}) {
    const harness = new FakeHarness('next-turn')
    harness.id = 'claude-code'
    harness.getPermissionModes = async () => [
      { value: 'bypassPermissions', label: 'Full', isDefault: true }, { value: 'manual', label: 'Ask' }, { value: 'acceptEdits', label: 'Edits' },
    ]
    h.harness = harness
    await startSession({ localId: id, projectPath: '/tmp/project', initialPrompt: 'first', ...(permissionMode ? { permissionMode } : {}), ...extra } as never)
    await flush()
    return harness
  }

  it('starts only sessions within the ceiling, counting the harness default', async () => {
    await expect(device(() => launch('ac-full', 'bypassPermissions'))).rejects.toEqual(refused)
    await expect(device(() => launch('ac-default'))).rejects.toEqual(refused)
    await expect(device(() => launch('ac-edits', 'acceptEdits'))).rejects.toEqual(refused)
    await expect(device(() => launch('ac-unknown', 'mystery'))).rejects.toEqual(refused)
    await expect(device(() => launch('ac-agency', 'manual', { agencyId: 'team' }))).rejects.toEqual(refused)
    expect(h.sessions.has('ac-full')).toBe(false)
    expect((await device(() => launch('ac-ask', 'manual'))).received).toEqual(['first'])
  })

  it('cannot reach, resume, or steer a full-access session', async () => {
    const harness = await launch('ac-owner', 'bypassPermissions')
    await sendInput('ac-owner', 'mine')
    const [mine] = listQueued('ac-owner')
    await expect(device(() => sendInput('ac-owner', 'x'))).rejects.toEqual(refused)
    await expect(device(() => steerInput('ac-owner', 'x'))).rejects.toEqual(refused)
    await expect(device(() => updateQueued(mine!.id, 'x'))).rejects.toEqual(refused)
    await expect(device(() => steerQueued(mine!.id))).rejects.toEqual(refused)
    await expect(device(() => sendQueuedNow('ac-owner'))).rejects.toEqual(refused)
    expect(listQueued('ac-owner').map((m) => m.text)).toEqual(['mine'])
    expect(harness.received).toEqual(['first'])

    await interruptSession('ac-owner')
    await flush()
    await expect(device(() => sendInput('ac-owner', 'x'))).rejects.toEqual(refused)
    await expect(device(() => resumeSession('ac-owner'))).rejects.toEqual(refused)
    expect(harness.received).toEqual(['first'])
  })

  it('cannot raise a session, and a refused change leaves it running as it was', async () => {
    await launch('ac-raise', 'manual')
    const live = getActiveSession('ac-raise')!
    live.status = 'idle'
    await expect(device(() => setPermissionMode('ac-raise', 'bypassPermissions'))).rejects.toEqual(refused)
    expect(getActiveSession('ac-raise')).toBe(live)
    expect(live.abortController.signal.aborted).toBe(false)
    expect(h.sessions.get('ac-raise')!.permissionMode).toBe('manual')
  })

  it('keeps a queued message back when the owner raises the session later', async () => {
    await launch('ac-queue', 'manual')
    await device(() => sendInput('ac-queue', 'from the device'))
    await sendInput('ac-queue', 'edited by the device')
    await device(() => updateQueued(listQueued('ac-queue')[1]!.id, 'changed'))
    expect([...h.rows.values()].map((r) => (r as { maxAccess: string }).maxAccess)).toEqual(['ask', 'ask'])
    await interruptSession('ac-queue')
    await flush()
    h.sessions.get('ac-queue')!.permissionMode = 'bypassPermissions'

    const harness = await launch('ac-other', 'manual')
    harness.received.length = 0
    await sendInput('ac-queue', 'from the owner')
    await flush()
    expect(harness.received).toEqual(['from the owner'])
    expect(listQueued('ac-queue').map((m) => [m.text, m.state])).toEqual([['from the device', 'held'], ['changed', 'held']])

    await sendQueuedNow('ac-queue', { adopt: true })
    harness.endTurn()
    await flush()
    expect(harness.received).toEqual(['from the owner', 'from the device'])
  })

  it('treats a worker as its parent, which receives its report', async () => {
    await launch('ac-parent', 'bypassPermissions')
    await launch('ac-child', 'manual')
    h.sessions.get('ac-child')!.parentSessionId = 'ac-parent'
    await expect(device(() => sendInput('ac-child', 'x'))).rejects.toEqual(refused)
    h.sessions.get('ac-parent')!.permissionMode = 'manual'
    getActiveSession('ac-parent')!.permissionMode = 'manual' as never
    await expect(device(() => sendInput('ac-child', 'x'))).resolves.toBeUndefined()
  })
})
