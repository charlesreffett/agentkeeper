import { computed, onMounted, onUnmounted, toValue, type MaybeRefOrGetter } from 'vue'
import { formatters, t } from '@/i18n'
import { useQuery, useMutation, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import type { AvailableModel, RoleEffort } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'

export type { AvailableModel }

export interface ModelOption extends AvailableModel {
  /** Compact form for tight button-group UIs; derived, since the harness
   *  reports no short label. */
  shortLabel: string
}

const SESSION_DEFAULT_VALUE = ''
const MODEL_STALE_TIME = 5 * 60 * 1000

export function formatContextWindow(value?: number): string | undefined {
  if (!value || !Number.isFinite(value) || value < 1) return undefined
  return t('shell.models.contextWindow', { size: formatters.value.compact(value) })
}

function toShortLabel(label: string): string {
  return label.split(/[\s(]/)[0]?.toLowerCase() || label
}

/** Readable name+version from a raw model id. `claude-opus-4-8` → `Opus 4.8`.
 *  Trailing snapshot dates (`-20250514`) are dropped. */
function prettyModelId(value: string): string {
  const tokens = value.replace(/^claude-/, '').split('-').filter((t) => !/^\d{6,}$/.test(t))
  const parts: string[] = []
  let version: string[] = []
  const flush = () => { if (version.length) { parts.push(version.join('.')); version = [] } }
  for (const t of tokens) {
    if (/^\d+$/.test(t)) version.push(t)
    else { flush(); parts.push(t.charAt(0).toUpperCase() + t.slice(1)) }
  }
  flush()
  return parts.join(' ')
}

/** Best-effort name for a raw model id the harness didn't report (a
 *  legacy/persisted value). `claude-fable-5` → `Fable 5 (unavailable)`. */
function humanizeModelId(value: string): string {
  return t('shell.models.unavailableModel', { model: prettyModelId(value) })
}

function syntheticOption(value: string): ModelOption {
  return { value, label: humanizeModelId(value), shortLabel: toShortLabel(value) }
}

/** Find a catalog row by either its selectable alias or the concrete model id
 * the harness reports on assistant messages. */
export function findModelOption(models: ModelOption[], value?: string | null): ModelOption | undefined {
  if (!value) return undefined
  return models.find((model) => model.value === value || model.resolvedModel === value)
}

export function useModelsQuery(runtimeId: MaybeRefOrGetter<RuntimeId>, harnessId?: MaybeRefOrGetter<string | undefined>) {
  const queryClient = useQueryClient()
  const id = () => toValue(harnessId)
  const runtime = () => toValue(runtimeId)

  const { data, isLoading } = useQuery({
    queryKey: computed(() => queryKeys.models.list(runtime(), id())),
    queryFn: () => window.agentkeeper.models.list(runtime(), id()),
    staleTime: MODEL_STALE_TIME,
  })

  let stopSnapshotListener: (() => void) | undefined
  onMounted(() => {
    stopSnapshotListener = window.agentkeeper.models.onChanged((snapshot, source) => {
      if (source !== runtime()) return
      const currentId = id()
      const current = queryClient.getQueryData<{ harnessId: string }>(queryKeys.models.list(runtime(), currentId))
      if (snapshot.harnessId === currentId || current?.harnessId === snapshot.harnessId) {
        queryClient.setQueryData(queryKeys.models.list(runtime(), currentId), snapshot)
      }
      queryClient.setQueryData(queryKeys.models.list(runtime(), snapshot.harnessId), snapshot)
    })
  })
  onUnmounted(() => stopSnapshotListener?.())

  const { mutate: refresh, isPending: isRefreshing } = useMutation({
    mutationFn: () => window.agentkeeper.models.refresh(runtime(), id()),
    onSuccess: (result) => {
      queryClient.setQueryData(queryKeys.models.list(runtime(), id()), result)
    },
  })

  function refreshIfStale(): void {
    const refreshedAt = data.value?.refreshedAt
    if (data.value?.status === 'refreshing') return
    if (refreshedAt === null || refreshedAt === undefined || Date.now() - refreshedAt >= MODEL_STALE_TIME) refresh()
  }

  const models = computed<ModelOption[]>(() =>
    (data.value?.models ?? []).map((m) => ({ ...m, shortLabel: toShortLabel(m.label) })))
  const error = computed(() => data.value?.error)
  const status = computed(() => data.value?.status)
  const isEmpty = computed(() => !isLoading.value && models.value.length === 0)
  const defaultValue = computed(() => models.value.find((m) => m.isDefault)?.value ?? models.value[0]?.value ?? '')

  /** The concrete model a stored value maps to within this harness. An id the
   *  harness reports is kept as-is; an off-list alias (`default`, `''`, or a
   *  value from another harness) resolves to this harness's `isDefault` model
   *  when it has one — so the picker highlights a real row instead of a phantom
   *  "unavailable" entry. Genuinely unknown ids (no default) pass through. */
  function effectiveValueFor(selected?: string | null): string {
    const matched = findModelOption(models.value, selected)
    if (matched) return matched.value
    return defaultValue.value || selected || SESSION_DEFAULT_VALUE
  }

  /** Options for a picker, guaranteeing the currently-selected value stays
   *  visible even if the harness no longer reports it (legacy stored model). */
  function optionsFor(selected?: string | null): ModelOption[] {
    const opts = models.value
    const eff = effectiveValueFor(selected)
    if (eff && eff !== SESSION_DEFAULT_VALUE && !opts.some((o) => o.value === eff)) {
      return [...opts, syntheticOption(eff)]
    }
    return opts
  }

  /** Same as optionsFor, prefixed with a "Session default" (empty value) entry
   *  for role editors where blank means inherit. */
  function optionsWithDefaultFor(selected?: string | null): ModelOption[] {
    return [{ value: SESSION_DEFAULT_VALUE, label: t('shell.models.sessionDefault'), shortLabel: t('shell.models.default').toLocaleLowerCase() }, ...optionsFor(selected)]
  }

  /** Human label for a selected model that always names the concrete
   *  model+version — resolving `default`/aliases via `resolvedModel` — so a
   *  live session never just reads "Default". Off-list ids are humanized. */
  function resolvedLabelFor(value?: string | null): string {
    const opts = models.value
    const eff = effectiveValueFor(value)
    const m = eff ? findModelOption(opts, eff) : opts.find((o) => o.isDefault)
    if (m?.resolvedModel) return prettyModelId(m.resolvedModel)
    if (m) return m.label
    if (eff) return prettyModelId(eff)
    return t('shell.models.default')
  }

  /** Effort levels the harness reports for the model. Empty means the model
   *  takes no effort setting, so callers hide the control. */
  function modelFor(value?: string | null): AvailableModel | undefined {
    const eff = effectiveValueFor(value)
    return models.value.find((x) => x.value === eff)
  }
  function effortLevelsFor(value?: string | null): RoleEffort[] {
    return modelFor(value)?.effortLevels ?? []
  }
  function defaultEffortFor(value?: string | null): RoleEffort | undefined {
    return modelFor(value)?.defaultEffort
  }

  return { models, error, status, isLoading, isEmpty, defaultValue, refresh, refreshIfStale, isRefreshing, optionsFor, optionsWithDefaultFor, effortLevelsFor, defaultEffortFor, resolvedLabelFor, effectiveValueFor }
}
