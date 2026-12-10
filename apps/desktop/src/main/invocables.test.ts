import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Skill, SlashCommand } from '../shared/ipc-contract'

const state = vi.hoisted(() => ({
  commands: [] as SlashCommand[],
  skills: [] as Skill[],
  plugins: [] as Array<Record<string, unknown>>,
  invocation: 'slash' as 'slash' | 'sigil' | 'none',
}))

vi.mock('./commands', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./commands')>()),
  listCommands: async () => state.commands,
}))
vi.mock('./skills', () => ({ listSkills: async () => state.skills }))
vi.mock('./harness/index', () => ({
  getHarness: (id: string) => ({
    id,
    capabilities: { skillInvocation: state.invocation },
    listPluginInvocables: async () => state.plugins,
  }),
}))

const { listInvocables, prepareInput } = await import('./invocables')

function skill(patch: Partial<Skill> = {}): Skill {
  return {
    id: 'impeccable', scope: 'project', projectPath: '/p', path: '/p/.agents/skills/impeccable',
    locations: [], harnessIds: ['claude-code', 'codex'], managed: true, conflict: false,
    namespace: 'local', name: 'impeccable', description: 'Design work', userInvocable: true, body: '', ...patch,
  }
}

function command(patch: Partial<SlashCommand> = {}): SlashCommand {
  return {
    id: 'review', scope: 'project', projectPath: '/p', path: '/p/.agents/commands/review.md', locations: [],
    harnessIds: [], shared: true, conflict: false, name: 'Review', body: 'Review $ARGUMENTS carefully.', ...patch,
  }
}

beforeEach(() => {
  state.commands = [command()]
  state.skills = [skill()]
  state.plugins = []
  state.invocation = 'slash'
})

describe('prepareInput', () => {
  it('expands AgentKeeper commands with their arguments', async () => {
    expect(await prepareInput('/p', 'claude-code', '/review src/app.ts')).toBe('Review src/app.ts carefully.')
  })

  it('passes a leading slash skill through for slash harnesses', async () => {
    expect(await prepareInput('/p', 'claude-code', '/impeccable audit header')).toBe('/impeccable audit header')
  })

  it('rewrites a skill to a sigil mention for sigil harnesses', async () => {
    state.invocation = 'sigil'
    expect(await prepareInput('/p', 'codex', '/impeccable audit header')).toBe('$impeccable audit header')
    expect(await prepareInput('/p', 'codex', '/impeccable')).toBe('$impeccable')
  })

  it('points harnesses without native skills at the skill file', async () => {
    state.invocation = 'none'
    const prompt = await prepareInput('/p', 'cursor', '/impeccable audit')
    expect(prompt).toContain('/p/.agents/skills/impeccable/SKILL.md')
    expect(prompt).toContain('Arguments: audit')
  })

  it('leaves unknown names, mid-text slashes and plain prompts untouched', async () => {
    for (const text of ['/unknown thing', 'please run /impeccable', 'hello']) {
      expect(await prepareInput('/p', 'claude-code', text)).toBe(text)
    }
  })

  it('does not natively invoke skills the harness cannot discover', async () => {
    state.invocation = 'sigil'
    state.skills = [skill({ harnessIds: ['claude-code'] })]
    expect(await prepareInput('/p', 'codex', '/impeccable audit')).toBe('/impeccable audit')
  })
})

describe('listInvocables', () => {
  it('hides opted-out skills and lets commands shadow same-named skills', async () => {
    state.skills = [skill(), skill({ id: 'review', name: 'review' }), skill({ id: 'internal', name: 'internal', userInvocable: false })]
    const items = await listInvocables('/p', 'claude-code')
    expect(items.map(i => `${i.kind}:${i.name}`)).toEqual(['skill:impeccable', 'command:review'])
  })

  it('includes harness plugin entries under their namespaced name', async () => {
    state.plugins = [{ kind: 'skill', name: 'caveman:caveman-commit', pluginName: 'caveman', description: 'Commit', path: '/x/SKILL.md', body: '' }]
    const items = await listInvocables('/p', 'claude-code')
    expect(items.find(i => i.source === 'plugin')).toMatchObject({ name: 'caveman:caveman-commit', pluginName: 'caveman' })
  })
})
