import { computed, onUnmounted, ref, watch } from 'vue'
import { useDictation } from './useDictation'
import { useSettingsQuery } from './useSettingsQuery'
import { useSpeechOutput } from './useSpeechOutput'
import { player } from '@/voice/player'
import type MessageInput from '@/components/MessageInput.vue'
type Phase = 'off' | 'listening' | 'review' | 'working' | 'speaking' | 'paused'
export function useVoiceConversation(
  id: () => string,
  agent: () => string,
  status: () => string | undefined,
  composer: () => InstanceType<typeof MessageInput> | null,
  interrupt: () => Promise<void>,
) {
  const { settings } = useSettingsQuery()
  const config = computed(() => settings.value?.voice)
  const phase = ref<Phase>('off'),
    auto = ref(false)
  const active = computed(() => phase.value !== 'off')
  let silence = 0,
    voiced = 0,
    started = 0,
    epoch = 0,
    reply: string[] = [],
    review = ''
  const running = () => ['running', 'starting'].includes(status() ?? '')
  function listen() {
    if (!active.value || phase.value === 'paused') return
    if (running()) {
      working()
      return
    }
    phase.value = review ? 'review' : 'listening'
    silence = voiced = 0
    void mic.start()
  }
  function exit() {
    epoch++
    phase.value = 'off'
    reply = []
    review = ''
    mic.cancel()
    player.stop()
    void window.agentkeeper.voice.indicator(false)
  }
  function toggle() {
    if (active.value) return exit()
    composer()?.cancelMic()
    player.stop()
    auto.value = config.value?.autoSendTranscripts === true
    phase.value = 'listening'
    void window.agentkeeper.voice.indicator(true)
    listen()
  }
  function transcript(text: string) {
    if (!active.value || phase.value === 'paused') return
    const box = composer()
    if (!box) return exit()
    const command = text
      .toLowerCase()
      .replace(/[.!?]+$/, '')
      .trim()
    if (command === 'exit voice' || command === 'stop') return exit()
    if (command === 'cancel') {
      exit()
      void interrupt()
      return
    }
    if (phase.value === 'working') {
      working()
      return
    }
    if (command === 'send' && review && review === box.getText() && !box.getAttachments().length) {
      box.send()
      return
    }
    if (!text || command === 'send') return listen()
    const clean = !box.getText().trim() && !box.getAttachments().length
    box.insertTranscript(text)
    review = box.getText()
    if (clean && auto.value && review.trim() === text) {
      box.send()
      return
    }
    listen()
  }
  function level(value: number) {
    if (voiced === 0) mic.trim()
    if (phase.value === 'speaking' && performance.now() - started < 300) return
    if (value > 0.022) {
      voiced++
      silence = 0
      if (phase.value === 'speaking' && voiced >= 4) {
        epoch++
        player.stop()
        phase.value = 'listening'
      }
    } else if (++silence >= 60) {
      if (voiced >= 4) void mic.stop()
      else voiced = 0
    }
  }
  const mic = useDictation(transcript, level, () => {
    exit()
    void player.speak(['Please check your microphone and voice settings.'])
  })
  function receive(chunks: string[]) {
    if (!active.value) return false
    if (phase.value === 'working') reply.push(...chunks)
    return true
  }
  const autoRead = useSpeechOutput(id, receive)
  async function speak() {
    mic.cancel()
    const current = ++epoch
    phase.value = 'speaking'
    started = performance.now()
    silence = voiced = 0
    void mic.start()
    const chunks = reply
    reply = []
    await player.speak(chunks)
    if (current === epoch && phase.value === 'speaking') {
      mic.cancel()
      listen()
    }
  }
  function working() {
    if (!active.value || phase.value === 'paused') return
    epoch++
    mic.cancel()
    player.stop()
    review = ''
    phase.value = 'working'
    silence = voiced = 0
    void mic.start()
  }
  watch(status, (s) => {
    if (!active.value || phase.value === 'paused') return
    if (running()) {
      if (phase.value !== 'working') working()
    } else if (s === 'blocked' || s === 'error') {
      exit()
      void player.speak(['Please check the session.'])
    } else if (phase.value === 'working') {
      mic.cancel()
      if (reply.length) void speak()
      else listen()
    }
  })
  function focus() {
    if (!active.value) {
      if (!document.hasFocus() || document.hidden) player.stop()
      return
    }
    if (config.value?.backgroundConversation) return
    if (document.hidden || !document.hasFocus()) {
      epoch++
      mic.cancel()
      player.stop()
      phase.value = 'paused'
      reply = []
    } else if (phase.value === 'paused') {
      phase.value = 'listening'
      listen()
    }
  }
  let held = false
  function key(e: KeyboardEvent) {
    if (!active.value) return
    if (e.key === 'Escape') exit()
    const modifier = config.value?.pushToTalkShortcut === 'Control+Space' ? e.ctrlKey : e.altKey
    if (e.code === 'Space' && (modifier || held)) {
      held = e.type === 'keydown'
      e.preventDefault()
      e.stopPropagation()
      if (e.type === 'keyup' && mic.state.value === 'listening') void mic.stop()
    }
  }
  const unsubscribe = window.agentkeeper.voice.onStop(exit)
  window.addEventListener('keydown', key, true)
  window.addEventListener('keyup', key, true)
  window.addEventListener('blur', focus)
  window.addEventListener('focus', focus)
  document.addEventListener('visibilitychange', focus)
  watch([id, agent], exit)
  watch(
    () => config.value?.dictationEnabled,
    (v) => {
      if (!v) exit()
    },
  )
  onUnmounted(() => {
    exit()
    unsubscribe()
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('keyup', key, true)
    window.removeEventListener('blur', focus)
    window.removeEventListener('focus', focus)
    document.removeEventListener('visibilitychange', focus)
  })
  const label = computed(() =>
    mic.state.value === 'transcribing'
      ? 'Transcribing…'
      : phase.value === 'review'
        ? 'Review · Say “send” or press ⌘↩'
        : phase.value === 'working'
          ? 'Working…'
          : phase.value,
  )
  return { active, auto, autoRead, label, toggle, working, exit, config }
}
