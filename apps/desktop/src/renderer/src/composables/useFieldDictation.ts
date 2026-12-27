import { watch, type Ref } from 'vue'
import { DictationRange } from '@/lib/composerText'
import { useDictation } from './useDictation'

/** Dictation that writes into a text field while the person is still talking. */
export function useFieldDictation(
  field: Ref<HTMLTextAreaElement | null | undefined>,
  text: Ref<string>,
  onWrite?: () => void,
) {
  const range = new DictationRange()
  let writing = false
  function sync(el: HTMLTextAreaElement) {
    writing = true
    text.value = el.value
    writing = false
    onWrite?.()
  }
  function write(value: string) {
    const el = field.value
    if (!el || !value) return
    range.write(el, value)
    sync(el)
  }
  function insert(value: string) {
    write(value)
    range.release()
    if (value) field.value?.focus()
  }
  const mic = useDictation(insert, undefined, undefined, {
    preview: write,
    end: () => range.release(),
    discard() {
      const el = field.value
      if (el && range.discard(el)) sync(el)
    },
  })
  watch(text, (now, before) => {
    if (writing || mic.state.value === 'idle') return
    // A pending result must never replace a new draft, or text the user has
    // taken over by editing it.
    if (mic.state.value === 'transcribing' || !range.rebase(before, now)) mic.cancel()
  }, { flush: 'sync' })
  return { ...mic, insert, hasPreview: () => range.active }
}
