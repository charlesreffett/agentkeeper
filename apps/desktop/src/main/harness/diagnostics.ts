import type { HarnessAdapter } from '@agentkeeper/core'
import type { HarnessUpdatesSnapshot } from '../../shared/ipc-contract'


/** True when a spawned binary couldn't be found at all (ENOENT) — the harness
 *  can't run regardless of auth/config, and the user-facing message should say
 *  so instead of reporting a cryptic spawn error. */
export function isMissingBinary(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === 'ENOENT'
  )
}

function failure(error: unknown): { error: string } {
  return { error: error instanceof Error ? error.message : String(error) }
}

/**
 * Availability, authentication, and install state for each harness. Probes are
 * independent: one broken CLI must not hide the report for the others.
 */
export async function collectHarnessDiagnostics(
  adapters: HarnessAdapter[],
  updates: HarnessUpdatesSnapshot,
) {
  return Promise.all(adapters.map(async (adapter) => {
    const [availability, auth] = await Promise.all([
      adapter.probeAvailability().catch(failure),
      adapter.probeAuthDetail
        ? adapter.probeAuthDetail().catch(failure)
        : adapter.resolveAuth().then(({ type }) => ({ type }), failure),
    ])
    const install = updates.harnesses.find((h) => h.harnessId === adapter.id)
    return {
      id: adapter.id,
      name: adapter.name,
      availability,
      auth,
      binaryPath: install?.binaryPath ?? null,
      currentVersion: install?.currentVersion ?? null,
      latestVersion: install?.latestVersion ?? null,
      installSource: install?.source ?? null,
      versionCheckError: install?.checkError ?? null,
      sessionsRoot: adapter.getSessionsRoot(),
    }
  }))
}
