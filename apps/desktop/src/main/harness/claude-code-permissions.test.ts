import { describe, expect, it, vi } from 'vitest'

vi.mock('../secrets', () => ({ resolveClaudeAuth: vi.fn(), harnessSecrets: {} }))

const { claudePermissionModes } = await import('./claude-code')

describe('Claude permission modes', () => {
  it('lists the CLI choices with full access default, plan flagged, and the legacy id aliased', () => {
    const modes = claudePermissionModes(`  --permission-mode <mode>   Permission mode
                             (choices: "acceptEdits", "bypassPermissions", "manual", "plan", "newMode")
  --other`)
    expect(modes.map((m) => m.value)).toEqual(['acceptEdits', 'bypassPermissions', 'manual', 'plan', 'newMode'])
    expect(modes.find((m) => m.isDefault)?.value).toBe('bypassPermissions')
    expect(modes.find((m) => m.plan)?.value).toBe('plan')
    expect(modes.find((m) => m.value === 'manual')?.aliases).toEqual(['default'])
    expect(modes.find((m) => m.value === 'newMode')?.label).toBe('newMode')
    expect(modes.filter((m) => m.requiresApproval).map((m) => m.value)).toEqual(['acceptEdits', 'manual'])
  })
})
