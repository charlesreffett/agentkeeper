import type { RuntimeId } from '@shared/runtime-identity'
import type { RuntimeSettings } from '@shared/settings-ownership'

/** Default model for a new draft on a harness: per-harness last-used memory
 *  wins, else the global default. Harness ids are resolved lazily so an
 *  undefined id falls back to the active harness. */
export function defaultModelFor(settings: Pick<RuntimeSettings, 'harnessId' | 'lastUsedModels' | 'defaultModel'>, harnessId?: string): string {
  const effective = harnessId ?? settings.harnessId
  return (effective ? settings.lastUsedModels?.[effective] : undefined) ?? settings.defaultModel
}

/** Remember a model pick per harness. A session pick records against the
 *  session's harness so browsing another harness (or its model) never leaks
 *  into the default harness's next draft. */
export async function rememberModel(runtimeId: RuntimeId, model: string, harnessId?: string): Promise<void> {
  if (!model) return
  const settings = await window.agentkeeper.settings.getRuntime(runtimeId)
  const effective = harnessId ?? settings.harnessId
  if (!effective) return
  const next = { ...(settings.lastUsedModels ?? {}), [effective]: model }
  void window.agentkeeper.settings.setRuntime(runtimeId, { lastUsedModels: next })
}
