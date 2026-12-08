import { describe, expect, it } from 'vitest'
import { repoRoot } from './ingest'

describe('repoRoot', () => {
  it('folds Claude Code and AgentKeeper worktrees into their repository', () => {
    expect(repoRoot('/w/gaia/.claude/worktrees/fix-123')).toBe('/w/gaia')
    expect(repoRoot('/w/agentkeeper--worktrees/feat/usage-view')).toBe('/w/agentkeeper')
    expect(repoRoot('/w/gaia/src')).toBe('/w/gaia/src')
    expect(repoRoot(null)).toBeNull()
  })
})
