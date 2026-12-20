import { onScopeDispose, watch, type Ref } from 'vue'

const owners = new Map<symbol, { matches: Range[]; selected: Range[] }>()
function refresh() {
  for (const [name, key] of [['conversation-search', 'matches'], ['conversation-search-selected', 'selected']] as const) {
    const ranges = [...owners.values()].flatMap(owner => owner[key])
    if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges))
    else CSS.highlights.delete(name)
  }
}

export function useSearchHighlights(root: Ref<HTMLElement | null>, query: Ref<string>) {
  const owner = Symbol()
  let observer: MutationObserver | undefined
  let frame: number | undefined
  function update() {
    frame = undefined
    const matches: Range[] = []
    const selected: Range[] = []
    const needle = query.value.trim().toLowerCase()
    if (root.value && needle) {
      for (const row of root.value.querySelectorAll<HTMLElement>('[data-search-match]')) {
        for (const block of row.querySelectorAll<HTMLElement>('[data-search-message] [data-message-text]')) {
          const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
            acceptNode: node => node.parentElement?.closest('button, [aria-hidden="true"], script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
          })
          const nodes: { node: Text; start: number; end: number }[] = []
          let text = ''
          while (walker.nextNode()) {
            const node = walker.currentNode as Text
            nodes.push({ node, start: text.length, end: text.length + node.length })
            text += node.data
          }
          const folded = text.toLowerCase()
          for (let offset = folded.indexOf(needle); offset >= 0; offset = folded.indexOf(needle, offset + needle.length)) {
            const start = nodes.find(entry => entry.end > offset)
            const end = nodes.find(entry => entry.end >= offset + needle.length)
            if (!start || !end) continue
            const range = document.createRange()
            range.setStart(start.node, offset - start.start)
            range.setEnd(end.node, offset + needle.length - end.start)
            matches.push(range)
            if (row.dataset.searchMatch === 'selected') selected.push(range)
          }
        }
      }
    }
    owners.set(owner, { matches, selected })
    refresh()
  }
  function schedule() {
    if (frame === undefined) frame = requestAnimationFrame(update)
  }
  watch(root, element => {
    observer?.disconnect()
    if (element) {
      observer = new MutationObserver(schedule)
      observer.observe(element, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-search-match'] })
    }
    schedule()
  }, { immediate: true, flush: 'post' })
  watch(query, schedule)
  onScopeDispose(() => {
    observer?.disconnect()
    if (frame !== undefined) cancelAnimationFrame(frame)
    owners.delete(owner)
    refresh()
  })
}
