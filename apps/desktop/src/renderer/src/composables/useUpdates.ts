import { computed, onBeforeUnmount, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { toast } from 'vue-sonner'
import type { AppUpdateState, HarnessUpdatesSnapshot, HarnessVersionState } from '@shared/ipc-contract'
import { queryKeys } from '@/lib/queryKeys'

const UPDATES_ROUTE = '/settings/updates'

export function useAppUpdates() {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: queryKeys.updates.app(),
    queryFn: () => window.agentkeeper.appUpdates.getState(),
    staleTime: Infinity,
  })
  const off = window.agentkeeper.appUpdates.onStateChanged((state: AppUpdateState) => {
    queryClient.setQueryData(queryKeys.updates.app(), state)
  })
  onBeforeUnmount(off)

  async function check() {
    queryClient.setQueryData(queryKeys.updates.app(), await window.agentkeeper.appUpdates.check())
  }
  async function download() {
    try { await window.agentkeeper.appUpdates.download() }
    catch (error) { toast.error('Update download failed', { description: errorMessage(error) }) }
  }
  function install() { void window.agentkeeper.appUpdates.install() }

  return { state: query.data, check, download, install }
}

export function useHarnessUpdates() {
  const queryClient = useQueryClient()
  const router = useRouter()
  const query = useQuery({
    queryKey: queryKeys.updates.harnesses(),
    queryFn: () => window.agentkeeper.harnessUpdates.getState(),
    staleTime: Infinity,
  })
  const off = window.agentkeeper.harnessUpdates.onStateChanged((snapshot: HarnessUpdatesSnapshot) => {
    queryClient.setQueryData(queryKeys.updates.harnesses(), snapshot)
  })
  onBeforeUnmount(off)

  const harnesses = computed(() => query.data.value?.harnesses ?? [])
  const outdated = computed(() => harnesses.value.filter((h) => h.status === 'outdated'))
  const updatable = computed(() => outdated.value.filter((h) => h.canUpdate))
  const busy = computed(() => harnesses.value.filter((h) => h.activity === 'updating'))

  const check = useMutation({
    mutationFn: () => window.agentkeeper.harnessUpdates.check(),
    onSuccess: (snapshot) => queryClient.setQueryData(queryKeys.updates.harnesses(), snapshot),
    onError: (error) => toast.error('Could not check for harness updates', { description: errorMessage(error) }),
  })

  function announceResult(state: HarnessVersionState) {
    const result = state.lastResult
    if (!result) return
    if (result.outcome === 'updated') {
      toast.success(`${state.harnessName} updated to ${result.toVersion}`, {
        description: 'New turns use the new version; running turns finish on the old one.',
      })
    } else if (result.outcome === 'unchanged') {
      toast.info(`${state.harnessName} is unchanged`, { description: result.message })
    } else {
      toast.error(`${state.harnessName} update failed`, {
        description: result.message,
        action: { label: 'Details', onClick: () => { void router.push(UPDATES_ROUTE) } },
      })
    }
  }

  /** Updates run one at a time: two harnesses can share a package manager,
   *  and npm/brew don't tolerate concurrent global installs. */
  async function update(ids: string[]) {
    for (const id of ids) {
      try {
        announceResult(await window.agentkeeper.harnessUpdates.update(id))
      } catch (error) {
        const name = harnesses.value.find((h) => h.harnessId === id)?.harnessName ?? id
        toast.error(`${name} update failed`, { description: errorMessage(error) })
      }
    }
    void queryClient.invalidateQueries({ queryKey: ['harness'] })
    void queryClient.invalidateQueries({ queryKey: ['models'] })
  }

  return { snapshot: query.data, harnesses, outdated, updatable, busy, check, update }
}

const ANNOUNCED_KEY = 'agentkeeper.announcedUpdates'

function readAnnounced(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(ANNOUNCED_KEY) ?? '[]') as unknown
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [])
  } catch {
    return new Set()
  }
}

function joinNames(names: string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`
}

/** One toast per newly seen release; afterwards the sidebar pill carries it,
 *  so dismissing the toast never hides an update. Mount once, in the shell. */
export function useUpdateAnnouncements() {
  const router = useRouter()
  const { harnesses, outdated, update } = useHarnessUpdates()
  const { state: app } = useAppUpdates()

  const candidates = computed(() => {
    // Results arrive per harness; waiting for the check to settle folds them
    // into one toast instead of a stack.
    if (harnesses.value.some((h) => h.activity === 'checking')) return null
    const items = outdated.value.map((h) => ({ key: `${h.harnessId}@${h.latestVersion}`, harness: h }))
    const appVersion = app.value?.status === 'available' ? app.value.availableVersion : undefined
    return { items, appKey: appVersion ? `agentkeeper@${appVersion}` : null, appVersion }
  })

  watch(candidates, (next) => {
    if (!next) return
    const { items, appKey, appVersion } = next
    const announced = readAnnounced()
    const fresh = items.filter((item) => !announced.has(item.key))
    const appFresh = appKey !== null && !announced.has(appKey)
    if (fresh.length === 0 && !appFresh) return
    for (const item of fresh) announced.add(item.key)
    if (appKey) announced.add(appKey)
    localStorage.setItem(ANNOUNCED_KEY, JSON.stringify([...announced].slice(-100)))

    const review = { label: 'Review', onClick: () => { void router.push(UPDATES_ROUTE) } }
    if (fresh.length === 1 && !appFresh) {
      const h = fresh[0]!.harness
      toast(`${h.harnessName} ${h.latestVersion} is available`, {
        description: h.currentVersion ? `You have ${h.currentVersion}.` : undefined,
        action: h.canUpdate ? { label: 'Update', onClick: () => { void update([h.harnessId]) } } : review,
        duration: 12_000,
      })
      return
    }
    const names = [...(appFresh ? ['AgentKeeper'] : []), ...fresh.map((item) => item.harness.harnessName)]
    const oneClick = !appFresh && fresh.every((item) => item.harness.canUpdate)
    toast(names.length === 1 ? `AgentKeeper ${appVersion} is available` : `Updates available for ${joinNames(names)}`, {
      action: oneClick ? { label: 'Update all', onClick: () => { void update(fresh.map((item) => item.harness.harnessId)) } } : review,
      duration: 12_000,
    })
  }, { immediate: true })
}

function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
