import { describe, expect, it } from 'vitest'
import { MAX_RAILS, RAIL_WIDTH, clampRailWidth, closeOpenTab, defaultRail, openAgentTab, openFileTab, parseRails, serializeRails, type SessionRail } from './sessionRail'

describe('session rails', () => {
  it('survives a round trip', () => {
    const rails = new Map<string, SessionRail>([
      ['a', { ...defaultRail(), open: true, tab: 'diff', diffSource: { kind: 'turn', agent: 'x', turn: 3 } }],
      ['b', { ...defaultRail(), tab: 'browser', diffSource: { kind: 'commit', sha: 'abc' }, layout: 'focus', chatCollapsed: true }],
      ['c', openFileTab(openFileTab(defaultRail(), 'src/a.ts', 4), 'b.ts')],
      ['d', openAgentTab(openAgentTab(openFileTab(defaultRail(), 'a.ts'), { agentLocalId: 'dev' }), { agentLocalId: 'dev', subagent: { toolUseId: 'call', name: 'Explore' } })],
    ])
    expect(parseRails(serializeRails(rails))).toEqual(rails)
  })

  it('replaces what it cannot read with defaults', () => {
    for (const json of [null, '', '{', '{}', 'null', '[1, null, ["x"]]']) expect([...parseRails(json).values()].every((rail) => !rail.open), String(json)).toBe(true)
    expect(parseRails('[["a", {"open": "yes", "tab": "gone", "layout": "x", "chatCollapsed": 1, "diffSource": {"kind": "turn"}}]]').get('a')).toEqual(defaultRail())
    expect(parseRails('[["a", {"tab": "file:gone.ts", "opened": [null, 3, {"kind": "file", "path": 1}, {"kind": "file", "path": "a.ts", "line": "x", "from": {"tab": "file:a.ts"}}, {"kind": "file", "path": "a.ts"}]}]]').get('a')).toEqual({
      ...defaultRail(),
      opened: [{ kind: 'file', id: 'file:a.ts', path: 'a.ts', from: { open: true, tab: 'files' } }],
    })
  })

  it('drops the least recently used beyond the limit', () => {
    const rails = new Map(Array.from({ length: MAX_RAILS + 5 }, (_, i) => [`s${i}`, defaultRail()] as const))
    const kept = [...parseRails(serializeRails(rails)).keys()]
    expect(kept).toHaveLength(MAX_RAILS)
    expect(kept[0]).toBe('s5')
  })

  it('keeps the width in range', () => {
    expect(clampRailWidth(NaN)).toBe(RAIL_WIDTH.default)
    expect(clampRailWidth(0)).toBe(RAIL_WIDTH.min)
    expect(clampRailWidth(5)).toBe(RAIL_WIDTH.max)
    expect(clampRailWidth(0.5)).toBe(0.5)
  })
})

describe('file tabs', () => {
  const at = (tab: SessionRail['tab'], open = true): SessionRail => ({ ...defaultRail(), open, tab })

  it('returns to where the file was opened', () => {
    expect(closeOpenTab(openFileTab(at('diff'), 'a.ts'), 'file:a.ts')).toEqual(at('diff'))
    expect(closeOpenTab(openFileTab(at('git', false), 'a.ts'), 'file:a.ts')).toEqual(at('git', false))
  })

  it('opens a file once and moves to the new line', () => {
    const rail = openFileTab(openFileTab(at('diff'), 'a.ts', 3), 'a.ts', 9)
    expect(rail.opened).toEqual([{ kind: 'file', id: 'file:a.ts', path: 'a.ts', line: 9, from: { open: true, tab: 'diff' } }])
    expect(openFileTab(rail, 'a.ts').opened[0]).not.toHaveProperty('line')
  })

  it('goes back to the latest place it was opened from', () => {
    const rail = openFileTab({ ...openFileTab(at('diff'), 'a.ts'), tab: 'git' }, 'a.ts')
    expect(closeOpenTab(rail, 'file:a.ts').tab).toBe('git')
    const reopened = openFileTab({ ...openFileTab(at('diff'), 'a.ts'), open: false }, 'a.ts')
    expect(closeOpenTab(reopened, 'file:a.ts')).toEqual(at('diff', false))
  })

  it('stays put when another tab is closed, and skips closed origins', () => {
    const rail = openFileTab(openFileTab(at('diff'), 'a.ts'), 'b.ts')
    const closed = closeOpenTab(rail, 'file:a.ts')
    expect(closed.tab).toBe('file:b.ts')
    expect(closeOpenTab(closed, 'file:b.ts')).toEqual(at('diff'))
  })

  it('never ends on a closed tab, even when files were opened from each other', () => {
    let rail = openFileTab(openFileTab(openFileTab(at('git'), 'a.ts'), 'b.ts'), 'a.ts')
    rail = closeOpenTab(rail, 'file:a.ts')
    expect(rail.tab).toBe('file:b.ts')
    rail = closeOpenTab(rail, 'file:b.ts')
    expect([rail.tab, rail.opened]).toEqual(['files', []])
  })

  it('ignores tabs that cannot be closed', () => {
    const rail = at('git')
    expect(closeOpenTab(rail, 'git')).toBe(rail)
  })

  it('opens an agent once, apart from the subagents it started', () => {
    const subagent = { agentLocalId: 'dev', subagent: { toolUseId: 'call', name: 'Explore' } }
    const rail = openAgentTab(openAgentTab(openAgentTab(at('diff'), { agentLocalId: 'dev' }), subagent), { agentLocalId: 'dev' })
    expect(rail.opened.map((tab) => tab.id)).toEqual(['agent:dev', 'agent:call'])
    expect(closeOpenTab(closeOpenTab(rail, 'agent:dev'), 'agent:call').tab).toBe('files')
    expect(closeOpenTab(openAgentTab(at('diff', false), subagent), 'agent:call')).toEqual(at('diff', false))
  })
})
