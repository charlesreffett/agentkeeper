import { isOfferedPermissionMode, type HarnessPermissionMode } from './ipc-contract'

/** The mode to hand the harness. Accepts the harness's own ids (including
 *  ones not offered, so existing sessions keep their mode), ids it has since
 *  renamed (`aliases`), and the generic `plan` request; anything else —
 *  typically a mode chosen on another harness — becomes the default among the
 *  offered modes. Harnesses without modes get none. */
export function resolvePermissionMode(modes: HarnessPermissionMode[], requested: string | null | undefined): string | undefined {
  if (!modes.length) return undefined
  if (requested) {
    const match = modes.find((m) => m.value === requested || m.aliases?.includes(requested))
    if (match) return match.value
    if (requested === 'plan') {
      const plan = modes.find((m) => m.plan)
      if (plan) return plan.value
    }
  }
  const offered = modes.filter(isOfferedPermissionMode)
  const fallback = offered.find((m) => m.isDefault) ?? offered.find((m) => !m.plan) ?? offered[0]
  return fallback?.value
}
