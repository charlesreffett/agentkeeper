import { ref, watch, computed } from 'vue'
import type { Ref } from 'vue'
import type { Invocable } from '@shared/ipc-contract'
import type { ProjectScope } from '@shared/runtime-identity'

const LEADING_NAME = /^\/(\S+)[ \t]+$/

function matches(item: Invocable, prefix: string): boolean {
  const name = item.name.toLowerCase()
  if (name.startsWith(prefix)) return true
  // Plugin entries are namespaced; typing the bare name should still find them.
  const colon = name.indexOf(':')
  return colon !== -1 && name.slice(colon + 1).startsWith(prefix)
}

export function useCommandAutocomplete(
  text: Ref<string>,
  scope: Ref<ProjectScope | null>,
  harnessId: Ref<string | null | undefined>,
) {
  const allItems = ref<Invocable[]>([])
  const selectedIndex = ref(-1)
  const forceOpen = ref(false)

  async function load() {
    const harness = harnessId.value
    if (!harness || !scope.value) { allItems.value = []; return }
    try {
      allItems.value = await window.agentkeeper.commands.listInvocables(scope.value, harness)
    } catch {
      allItems.value = []
    }
  }

  watch([scope, harnessId], () => { void load() }, { immediate: true })

  const slashPrefix = computed<string | null>(() => {
    const v = text.value
    if (!v.startsWith('/')) return null
    const word = v.slice(1)
    if (word.includes(' ') || word.includes('\n')) return null
    return word.toLowerCase()
  })

  // Re-read on each fresh `/` so skills installed mid-session show up.
  watch(slashPrefix, (now, before) => {
    if (now !== null && before === null) void load()
  })

  const suggestions = computed<Invocable[]>(() => {
    if (forceOpen.value) return allItems.value
    const prefix = slashPrefix.value
    if (prefix === null) return []
    return allItems.value.filter((item) => matches(item, prefix))
  })

  const isOpen = computed(
    () =>
      (forceOpen.value && allItems.value.length > 0) ||
      (slashPrefix.value !== null && suggestions.value.length > 0),
  )

  /** Argument hint for the invocation the composer currently holds, shown
   *  until the user starts typing arguments. */
  const activeHint = computed<{ name: string; hint: string } | null>(() => {
    const match = text.value.match(LEADING_NAME)
    if (!match) return null
    const item = allItems.value.find((i) => i.name === match[1])
    return item?.argumentHint ? { name: item.name, hint: item.argumentHint } : null
  })

  watch(suggestions, () => {
    selectedIndex.value = -1
  })

  // Drop out of force-open the instant the user types; prefix filter takes over
  watch(text, () => {
    if (forceOpen.value) forceOpen.value = false
  })

  function moveUp() {
    if (!isOpen.value) return
    selectedIndex.value =
      selectedIndex.value <= 0 ? suggestions.value.length - 1 : selectedIndex.value - 1
  }

  function moveDown() {
    if (!isOpen.value) return
    selectedIndex.value =
      selectedIndex.value >= suggestions.value.length - 1 ? 0 : selectedIndex.value + 1
  }

  function selectIndex(i: number): Invocable | null {
    return suggestions.value[i] ?? null
  }

  function close() {
    selectedIndex.value = -1
    forceOpen.value = false
  }

  function openAll() {
    forceOpen.value = true
    selectedIndex.value = -1
    void load()
  }

  /** Replaces the leading `/word` (or an empty composer) with the picked
   *  invocation, keeping anything the user already typed after it. */
  function insertion(item: Invocable): string {
    const rest = text.value.startsWith('/') ? text.value.replace(/^\/\S*\s*/, '') : text.value
    return `/${item.name} ${rest}`
  }

  return { isOpen, suggestions, selectedIndex, activeHint, moveUp, moveDown, selectIndex, close, openAll, insertion }
}
