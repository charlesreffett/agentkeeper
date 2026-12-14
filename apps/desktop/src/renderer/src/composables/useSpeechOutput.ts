import { computed, onUnmounted, watch, reactive } from 'vue'
import { player } from '@/voice/player'
import { useSettingsQuery } from './useSettingsQuery'
const overrides = reactive(new Map<string, boolean>())
export type Reply = { session: string; chunks: string[] }
export function useSpeechOutput(id: () => string, receive: (chunks: string[]) => boolean, language?: () => string | undefined) {
  const { settings } = useSettingsQuery()
  const autoRead = computed({
    get: () => overrides.get(id()) ?? settings.value?.voice.autoReadReplies ?? false,
    set: (v) => {
      overrides.set(id(), v)
    },
  })
  function reply(event: Event) {
    const { session, chunks } = (event as CustomEvent<Reply>).detail
    if (session !== id() || !chunks.length || receive(chunks)) return
    if (document.hasFocus() && autoRead.value) void player.speak(chunks, language?.())
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape' || e.key.length === 1) player.stop()
  }
  window.addEventListener('voice-reply', reply)
  window.addEventListener('keydown', key)
  watch(id, () => player.stop())
  onUnmounted(() => {
    player.stop()
    window.removeEventListener('voice-reply', reply)
    window.removeEventListener('keydown', key)
  })
  return autoRead
}
