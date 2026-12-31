import { defaultModelFor } from '@/composables/useModelMemory'
import { useSessionStore } from '@/stores/sessions'
import { rememberedRunOn } from '@/lib/linkedProjects'
import { useRuntimesStore } from '@/stores/runtimes'
import { LOCAL_RUNTIME_ID, runtimeOf, type RuntimeId } from '@shared/runtime-identity'
import type { RoleEffort } from '@shared/ipc-contract'

export interface DraftTarget {
  runtimeId: RuntimeId
  /** Null for a session without a project. */
  projectPath: string | null
}

export function projectTarget(projectPath: string): DraftTarget {
  return { runtimeId: runtimeOf(projectPath), projectPath }
}

/** A session without a project runs where the last one did, if that machine is there. */
export function generalTarget(): DraftTarget {
  const last = rememberedRunOn(null)
  const runtimes = useRuntimesStore()
  return { runtimeId: last && runtimes.byId.has(last) && !runtimes.isOffline(last) ? last : LOCAL_RUNTIME_ID, projectPath: null }
}

/** Creates or focuses a draft with the defaults of the runtime it will run on. */
export async function openDraft(
  target: DraftTarget,
  overrides: { model?: string | null; harnessId?: string; effort?: RoleEffort; forkPrompt?: string; preparedWorktree?: { path: string; branch: string } } = {},
): Promise<string> {
  const settings = await window.agentkeeper.settings.getRuntime(target.runtimeId)
  const harnessId = overrides.harnessId ?? settings.harnessId
  return useSessionStore().createOrFocusDraft({
    ...target,
    defaultModel: overrides.model || defaultModelFor(settings, harnessId),
    defaultHarnessId: harnessId,
    defaultEffort: overrides.effort ?? settings.defaultEffort,
    defaultUseWorktree: settings.defaultUseWorktree,
    preparedWorktree: overrides.preparedWorktree,
    ...(overrides.forkPrompt ? { forkPrompt: overrides.forkPrompt } : {}),
  })
}
