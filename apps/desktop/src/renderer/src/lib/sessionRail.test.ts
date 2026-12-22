import { describe, expect, it } from 'vitest'
import { fitPaneSizes, paneDropPreview, paneRegionRect, paneDropTargets, MAX_RAILS, RAIL_WIDTH, clampRailWidth, closeOpenTab, defaultRail, openAgentTab, openFileTab, parseRails, serializeRails, type SessionRail } from './sessionRail'

describe('session rails', () => {
  it('survives a round trip', () => {
    const rails = new Map<string, SessionRail>([
      ['a', { ...defaultRail(), open: true, tab: 'diff', diffSource: { kind: 'turn', agent: 'x', turn: 3 } }],
      ['b', { ...defaultRail(), tab: 'browser', diffSource: { kind: 'commit', sha: 'abc' }, paneRegions: {}, chatCollapsed: true }],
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

describe('region layout migration', () => {
  it('migrates old focus placement and selections without persisting duplicate layout state', () => {
    const migrated = parseRails(JSON.stringify([['session', {
      open: true, panes: ['files', 'diff', 'terminal'], focusPanes: ['diff'],
      layout: 'focus', sideSelection: 'terminal', focusSelection: 'diff',
    }]]))
    const state = migrated.get('session')!
    expect(state.paneRegions).toEqual({ files: 'side-top', diff: 'focus-top', terminal: 'side-top' })
    expect(state.regionSelections).toEqual({ 'focus-top': 'diff', 'side-top': 'terminal' })
    const saved = JSON.parse(serializeRails(migrated))[0][1]
    expect(saved).not.toHaveProperty('focusPanes')
    expect(saved).not.toHaveProperty('layout')
    expect(saved).not.toHaveProperty('sideSelection')
    expect(parseRails(serializeRails(migrated))).toEqual(migrated)
  })
})

describe('sidebar drop targets', () => {
  it('offers one full sidebar target when empty, including when dragging its last tab', () => {
    expect(paneDropTargets(['terminal'], { terminal: 'focus-bottom' }, 'terminal', 'terminal').filter(target => target.id.startsWith('side')))
      .toEqual([{ id: 'side', region: 'side-top' }])
    expect(paneDropTargets(['terminal'], { terminal: 'side-bottom' }, 'terminal', 'terminal').filter(target => target.id.startsWith('side')))
      .toHaveLength(1)
  })

  it('offers top, join, and bottom targets when another sidebar tab remains', () => {
    const targets = paneDropTargets(['terminal', 'files'], { terminal: 'focus-bottom', files: 'side-top' }, 'terminal', 'terminal')
    expect(targets.filter(target => target.id.startsWith('side')).map(target => [target.id, target.region]))
      .toEqual([['side-top', 'side-top'], ['side-middle', 'side-top'], ['side-bottom', 'side-bottom']])
  })

  it('joins a bottom-only sidebar without creating a top split', () => {
    const targets = paneDropTargets(['terminal', 'files'], { files: 'side-bottom' }, 'terminal', 'terminal')
    expect(targets.find(target => target.id === 'side-middle')?.region).toBe('side-bottom')
  })

  it('joins the active sidebar group when already split', () => {
    const targets = paneDropTargets(['terminal', 'files', 'git'], { files: 'side-top', git: 'side-bottom' }, 'terminal', 'git')
    expect(targets.find(target => target.id === 'side-middle')?.region).toBe('side-bottom')
  })
})


describe('workspace dock geometry', () => {
  it('keeps main splits and sidebar splits in independent columns', () => {
    expect(paneRegionRect('focus-top', 0.2, 0.3, 0.4)).toEqual({ left: 0, top: 0, width: 0.6, height: 0.2 })
    expect(paneRegionRect('focus-bottom', 0.2, 0.3, 0.4)).toEqual({ left: 0, top: 0.7, width: 0.6, height: 0.3 })
    expect(paneRegionRect('side-top', 0.2, 0.3, 0.4)).toEqual({ left: 0.6, top: 0, width: 0.4, height: 1 })
  })
  it('keeps sidebar halves independent of main dock sizes', () => {
    expect(paneRegionRect('side-bottom', 0.2, 0.3, 0.4, 0.4))
      .toEqual({ left: 0.6, top: 0.4, width: 0.4, height: 0.6 })
  })
})

describe('hovered drop preview', () => {
  it('previews the whole empty sidebar even at its top and bottom edges', () => {
    const targets = paneDropTargets(['terminal'], { terminal: 'focus-bottom' }, 'terminal', 'terminal')
    for (const y of [0.05, 0.5, 0.95]) {
      expect(paneDropPreview(targets, 0.8, y, 0.4)).toEqual({ id: 'side', region: 'side-top', left: 0.6, top: 0, width: 0.4, height: 1 })
    }
  })
  it('switches from full sidebar to top/bottom halves only when occupied', () => {
    const targets = paneDropTargets(['terminal', 'files'], { files: 'side-top' }, 'terminal', 'terminal')
    expect(paneDropPreview(targets, 0.8, 0.5, 0.4)).toEqual({ id: 'side-middle', region: 'side-top', left: 0.6, top: 0, width: 0.4, height: 1 })
    expect(paneDropPreview(targets, 0.8, 0.1, 0.4)).toEqual({ id: 'side-top', region: 'side-top', left: 0.6, top: 0, width: 0.4, height: 0.5 })
    expect(paneDropPreview(targets, 0.8, 0.9, 0.4)).toEqual({ id: 'side-bottom', region: 'side-bottom', left: 0.6, top: 0.5, width: 0.4, height: 0.5 })
  })
  it('previews main halves only within the main column and nothing outside the workspace', () => {
    const targets = paneDropTargets([], {}, 'terminal', 'terminal')
    expect(paneDropPreview(targets, 0.2, 0.9, 0.4)).toEqual({ id: 'focus-bottom', region: 'focus-bottom', left: 0, top: 0.5, width: 0.6, height: 0.5 })
    expect(paneDropPreview(targets, -0.1, 0.5, 0.4)).toBeNull()
    expect(paneDropPreview(targets, 0.7, 1.1, 0.4)).toBeNull()
  })
})

describe('pane resize space', () => {
  it('enforces the sidebar minimum for small saved widths while preserving session room', () => {
    expect(fitPaneSizes(1000, 1000, { top: 0, bottom: 0, side: 0.1 }).side * 1000).toBeCloseTo(280)
    expect(fitPaneSizes(1000, 1000, { top: 0, bottom: 0, side: 0 }, true).side * 1000).toBeCloseTo(280)
    expect(fitPaneSizes(1000, 1000, { top: 0, bottom: 0, side: 0 }).side).toBe(0)
    // On narrow windows, preserve the session minimum before the sidebar preference.
    expect(fitPaneSizes(500, 1000, { top: 0, bottom: 0, side: 0.2 }).side * 500).toBeCloseTo(148)
  })

  it('allows panes beyond the former percentage caps until the session reaches its minimum', () => {
    expect(fitPaneSizes(2000, 2000, { top: 0.8, bottom: 0, side: 0.8 })).toEqual({ top: 0.8, bottom: 0, side: 0.8 })
    const fit = fitPaneSizes(1000, 1000, { top: 0.8, bottom: 0.4, side: 0.9 })
    expect((1 - fit.side) * 1000).toBeCloseTo(352)
    expect((1 - fit.top - fit.bottom) * 1000).toBeCloseTo(320)
  })
  it('keeps the session available when the window is smaller than its minimum', () => {
    expect(fitPaneSizes(300, 200, { top: 0.4, bottom: 0.4, side: 0.6 })).toEqual({ top: 0, bottom: 0, side: 0 })
  })
})

describe('occupied drop preview bounds', () => {
  it('uses a resized main pane instead of overlapping chat with the original half-height preview', () => {
    const targets = paneDropTargets(['terminal', 'diff'], { terminal: 'focus-bottom', diff: 'focus-top' }, 'diff', 'diff')
    const rect = { left: 0, top: 0.85, width: 1, height: 0.15 }
    expect(paneDropPreview(targets, 0.2, 0.95, 0.4, { 'focus-bottom': rect })).toEqual({ id: 'focus-bottom', region: 'focus-bottom', ...rect })
  })
  it('selects a tall occupied top pane by its actual bounds rather than the old midpoint', () => {
    const targets = paneDropTargets(['terminal'], {}, 'diff', 'diff')
    const rect = { left: 0, top: 0, width: 0.6, height: 0.7 }
    expect(paneDropPreview(targets, 0.2, 0.6, 0.4, { 'focus-top': rect })?.region).toBe('focus-top')
  })
  it('fits both edge and middle sidebar drops to an existing resized group', () => {
    const targets = paneDropTargets(['terminal', 'files'], { files: 'side-bottom' }, 'terminal', 'files')
    const rect = { left: 0.6, top: 0.8, width: 0.4, height: 0.2 }
    for (const y of [0.5, 0.9]) expect(paneDropPreview(targets, 0.8, y, 0.4, { 'side-bottom': rect })).toEqual({ id: y === 0.5 ? 'side-middle' : 'side-bottom', region: 'side-bottom', ...rect })
  })
})

describe('main drop previews with a collapsed sidebar', () => {
  it('fills the workspace for a new main region while retaining the sidebar destination', () => {
    const targets = paneDropTargets(['files'], { files: 'focus-bottom' }, 'diff', 'diff')
    expect(paneDropPreview(targets, 0.2, 0.1, 0.4, {}, 0))
      .toEqual({ id: 'focus-top', region: 'focus-top', left: 0, top: 0, width: 1, height: 0.5 })
    expect(paneDropPreview(targets, 0.2, 0.9, 0.4, {}, 0)?.width).toBe(1)
    expect(paneDropPreview(targets, 0.8, 0.5, 0.4, {}, 0)?.id).toBe('side')
  })
  it('uses the remaining width when the sidebar is visible, including its empty picker', () => {
    const targets = paneDropTargets([], {}, 'diff', 'diff')
    expect(paneDropPreview(targets, 0.2, 0.1, 0.4, {}, 0.4)?.width).toBe(0.6)
  })
})
