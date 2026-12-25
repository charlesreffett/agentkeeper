import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/vue-query'
import { toast } from 'vue-sonner'
import type { AppUpdateState, HarnessVersionState } from '@shared/ipc-contract'
import { queryKeys } from '@/lib/queryKeys'
import { useRuntimesStore } from '@/stores/runtimes'
import { formatters, t } from '@/i18n'
import { LOCAL_RUNTIME_ID, type RuntimeId } from '@shared/runtime-identity'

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
    catch (error) { toast.error(t('shell.updates.downloadFailed'), { description: errorMessage(error) }) }
  }
  function install() { void window.agentkeeper.appUpdates.install() }

  return { state: query.data, check, download, install }
}

/** One harness installation. The same harness on two machines is two installations. */
export interface RuntimeHarness extends HarnessVersionState {
  runtimeId: RuntimeId
  /** Unique across machines. */
  key: string
  /** With the machine when there are several. */
  displayName: string
}

/** Harness installations of every connected machine, or of one. */
export function useHarnessUpdates(only?: () => RuntimeId) {
  const queryClient = useQueryClient()
  const router = useRouter()
  // Keep update activity visible for the lifetime of the renderer request. A
  // background check or reconnect can replace the snapshot while the installer
  // is still running, briefly clearing the server-reported activity.
  const requestedUpdates = ref(new Set<string>())
  const runtimes = useRuntimesStore()
  const ids = computed(() => runtimes.connected.map(({ id }) => id).filter((id) => !only || id === only()))
  const results = useQueries({
    queries: computed(() => ids.value.map((id) => ({
      queryKey: queryKeys.updates.harnesses(id),
      queryFn: () => window.agentkeeper.harnessUpdates.getState(id),
      staleTime: Infinity,
    }))),
  })
  const off = window.agentkeeper.harnessUpdates.onStateChanged((snapshot, id) => {
    queryClient.setQueryData(queryKeys.updates.harnesses(id), snapshot)
  })
  onBeforeUnmount(off)

  const harnesses = computed<RuntimeHarness[]>(() => ids.value.flatMap((runtimeId, i) => (results.value[i]?.data?.harnesses ?? []).map((state) => ({
    ...state,
    runtimeId,
    key: `${runtimeId}:${state.harnessId}`,
    displayName: runtimes.several && !only ? `${state.harnessName} · ${runtimes.labelOf(runtimeId)}` : state.harnessName,
  }))))
  const outdated = computed(() => harnesses.value.filter((h) => h.status === 'outdated'))
  const updatable = computed(() => outdated.value.filter((h) => h.canUpdate))
  const busy = computed(() => {
    const states = new Map(harnesses.value.map((h) => [h.key, h]))
    for (const key of requestedUpdates.value) {
      const state = states.get(key)
      if (state && state.activity !== 'updating') states.set(key, { ...state, activity: 'updating' })
    }
    return [...states.values()].filter((h) => h.activity === 'updating')
  })

  const check = useMutation({
    mutationFn: () => Promise.all(ids.value.map(async (id) => {
      queryClient.setQueryData(queryKeys.updates.harnesses(id), await window.agentkeeper.harnessUpdates.check(id))
    })),
    onError: (error) => toast.error(t('shell.updates.checkFailed'), { description: errorMessage(error) }),
  })

  function announceResult(state: HarnessVersionState, harness: string) {
    const result = state.lastResult
    if (!result) return
    if (result.outcome === 'updated') {
      toast.success(t('shell.updates.updatedTo', { harness, version: result.toVersion }), {
        description: t('shell.updates.updatedHint'),
      })
    } else if (result.outcome === 'unchanged') {
      toast.info(t('shell.updates.unchanged', { harness }), { description: result.message })
    } else {
      toast.error(t('shell.updates.failed', { harness }), {
        description: result.message,
        action: { label: t('shell.updates.details'), onClick: () => { void router.push(UPDATES_ROUTE) } },
      })
    }
  }

  /** Updates run one at a time: two harnesses can share a package manager,
   *  and npm/brew don't tolerate concurrent global installs. */
  async function update(targets: RuntimeHarness[]) {
    for (const { key, runtimeId, harnessId, displayName } of targets) {
      requestedUpdates.value = new Set(requestedUpdates.value).add(key)
      try {
        announceResult(await window.agentkeeper.harnessUpdates.update(runtimeId, harnessId), displayName)
      } catch (error) {
        toast.error(t('shell.updates.failed', { harness: displayName }), { description: errorMessage(error) })
      } finally {
        const next = new Set(requestedUpdates.value)
        next.delete(key)
        requestedUpdates.value = next
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.harness.all(runtimeId) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.models.all(runtimeId) })
    }
  }

  return { snapshots: computed(() => results.value.flatMap((result) => result.data ?? [])), harnesses, outdated, updatable, busy, check, update }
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
    const items = outdated.value.map((h) => ({ key: `${h.runtimeId === LOCAL_RUNTIME_ID ? '' : `${h.runtimeId}:`}${h.harnessId}@${h.latestVersion}`, harness: h }))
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

    const review = { label: t('shell.updates.review'), onClick: () => { void router.push(UPDATES_ROUTE) } }
    if (fresh.length === 1 && !appFresh) {
      const h = fresh[0]!.harness
      toast(t('shell.updates.available', { name: h.displayName, version: h.latestVersion }), {
        description: h.currentVersion ? t('shell.updates.youHave', { version: h.currentVersion }) : undefined,
        action: h.canUpdate ? { label: t('shell.updates.update'), onClick: () => { void update([h]) } } : review,
        duration: 12_000,
      })
      return
    }
    const names = [...(appFresh ? [t('shell.updates.appName')] : []), ...fresh.map((item) => item.harness.displayName)]
    const oneClick = !appFresh && fresh.every((item) => item.harness.canUpdate)
    toast(names.length === 1 ? t('shell.updates.available', { name: t('shell.updates.appName'), version: appVersion ?? '' }) : t('shell.updates.availableFor', { names: formatters.value.list(names) }), {
      action: oneClick ? { label: t('shell.updates.updateAll'), onClick: () => { void update(fresh.map((item) => item.harness)) } } : review,
      duration: 12_000,
    })
  }, { immediate: true })
}

function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
