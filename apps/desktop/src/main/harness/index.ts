import { HarnessRegistry, type HarnessAdapter } from '@agentkeeper/core'
import { ClaudeCodeHarnessAdapter } from './claude-code'
import { OpenCodeHarnessAdapter } from './opencode'
import { CodexHarnessAdapter } from './codex'
import { cursorHarness, grokHarness, copilotHarness } from './acp'
import { InternalError } from '../translate'
import { STUB_HARNESS_ENV } from './bin'
import { StubHarnessAdapter } from './stub'

export const claudeCodeHarness = new ClaudeCodeHarnessAdapter()
export const openCodeHarness = new OpenCodeHarnessAdapter()
export const codexHarness = new CodexHarnessAdapter()

export const harnessRegistry = new HarnessRegistry()
harnessRegistry.register(claudeCodeHarness, true)
harnessRegistry.register(openCodeHarness)
harnessRegistry.register(codexHarness)
harnessRegistry.register(cursorHarness)
harnessRegistry.register(grokHarness)
harnessRegistry.register(copilotHarness)
const stubOnly = process.env[STUB_HARNESS_ENV] === '1'
if (stubOnly) harnessRegistry.register(new StubHarnessAdapter(), true)

/** Re-apply the user's saved harness choice as the registry default at startup.
 *  Guarded: an id whose adapter is no longer registered is ignored, so the
 *  first-registered harness stays the fallback. */
export function initHarnessDefault(id: string | undefined): void {
  if (stubOnly) return
  if (id && harnessRegistry.get(id)) harnessRegistry.setDefault(id)
}

export function getHarness(id?: string): HarnessAdapter {
  if (id) {
    const h = harnessRegistry.get(id)
    if (!h) throw new InternalError(`Harness '${id}' not registered`)
    return h
  }
  return harnessRegistry.getDefault()
}
