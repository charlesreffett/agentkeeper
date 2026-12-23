import { computed, onUnmounted, reactive } from 'vue'
import { player } from '@/voice/player'
import { useSettingsQuery } from './useSettingsQuery'
const overrides = reactive(new Map<string, boolean>())
export type Reply = { session: string; event?: string; chunks: string[] }
export function useSpeechOutput(id: () => string, receive: (chunks: string[]) => boolean, language?: () => string | undefined) {
  const { settings } = useSettingsQuery()
  const autoRead = computed({
    get: () => overrides.get(id()) ?? settings.value?.voice.autoReadReplies ?? false,
    set: (v) => {
      overrides.set(id(), v)
    },
  })
  function reply(event: Event) {
    const { session, event: source, chunks } = (event as CustomEvent<Reply>).detail
    if (session !== id() || !chunks.length || receive(chunks)) return
    if (document.hasFocus() && autoRead.value) player.enqueue(chunks, language?.(), source ? { event: source } : undefined)
  }
  // Only the reader controls stop reading: typing, searching, and switching sessions must not.
  window.addEventListener('voice-reply', reply)
  onUnmounted(() => window.removeEventListener('voice-reply', reply))
  return autoRead
}
