import { reactive } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { CleanupOptions, CleanupScope } from '@shared/ipc-contract'
import { useTaskCleanup } from './useTaskCleanup'

afterEach(() => vi.unstubAllGlobals())

it('passes cloneable scope and nested options over IPC and retains handoff fields', async () => {
  const handoff = {
    changes: 'Changed behavior', checks: 'Checks passed',
    unresolvedDecisions: 'Review still open', nextAction: 'Review feedback',
  }
  const scope = reactive<CleanupScope>({ kind: 'session', id: 'smoke' })
  const options = reactive<CleanupOptions>({
    handoff, forcePaths: ['/tmp/smoke'], skipPaths: ['/tmp/keep'], pushArchiveTags: false,
  })
  const execute = vi.fn(async (scope, options) => {
    expect(structuredClone(scope)).toEqual({ kind: 'session', id: 'smoke' })
    expect(structuredClone(options)).toEqual({
      handoff, forcePaths: ['/tmp/smoke'], skipPaths: ['/tmp/keep'], pushArchiveTags: false,
    })
    return { status: 'completed' }
  })
  const preview = vi.fn(async scope => {
    expect(structuredClone(scope)).toEqual({ kind: 'session', id: 'smoke' })
    return { scope, sessions: [], worktrees: [] }
  })
  const unsubscribe = vi.fn()
  vi.stubGlobal('window', { agentkeeper: { taskCleanup: {
    preview, execute, onProgress: () => unsubscribe,
  } } })
  const cleanup = useTaskCleanup()
  await cleanup.preview(scope)
  await cleanup.execute(options)
  expect(preview).toHaveBeenCalledOnce()
  expect(execute).toHaveBeenCalledOnce()
  expect(cleanup.error.value).toBeNull()
  expect(cleanup.report.value?.status).toBe('completed')
  expect(unsubscribe).toHaveBeenCalledOnce()
})
