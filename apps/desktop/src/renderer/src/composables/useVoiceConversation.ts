import { computed, onUnmounted, ref, watch } from 'vue'
import { t } from '@/i18n'
import { useDictation } from './useDictation'
import { eventShortcut, shortcutLabel } from './useShortcuts'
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
  language?: () => string | undefined,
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
  let held = ''
  const running = () => ['running', 'starting'].includes(status() ?? '')
  const backgrounded = () => document.hidden || !document.hasFocus()
  function listen() {
    if (!active.value || phase.value === 'paused') return
    if (status() === 'completed' || status() === 'error') return exit()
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
    held = ''
    // Leaving a session also lands here; reading the user started outside a conversation keeps going.
    const was = active.value
    phase.value = 'off'
    reply = []
    review = ''
    mic.cancel()
    if (!was) return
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
    // Edits and attachments made during review are the user's own, visible in
    // the composer, so "send" commits whatever is there now.
    if (command === 'send' && review) {
      if (box.send()) return
      if (!box.getText().trim() && !box.getAttachments().length) review = ''
      return listen()
    }
    if (!text || command === 'send') return listen()
    const clean = !box.getText().trim() && !box.getAttachments().length
    box.insertTranscript(text)
    review = box.getText()
    if (clean && auto.value && review.trim() === text) {
      if (!box.send()) listen()
      return
    }
    listen()
  }
  function level(value: number) {
    if (held) return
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
    void player.speak([t('sessions.voice.checkMicrophone')])
  })
  function receive(chunks: string[]) {
    if (!active.value) return false
    if (phase.value === 'working') reply.push(...chunks)
    return true
  }
  const autoRead = useSpeechOutput(id, receive, language)
  async function speak() {
    mic.cancel()
    const current = ++epoch
    phase.value = 'speaking'
    started = performance.now()
    silence = voiced = 0
    void mic.start()
    const chunks = reply
    reply = []
    await player.speak(chunks, language?.())
    if (current === epoch && phase.value === 'speaking') {
      mic.cancel()
      if (backgrounded() && !config.value?.backgroundConversation) phase.value = 'paused'
      else listen()
    }
  }
  function working() {
    if (!active.value || phase.value === 'paused') return
    epoch++
    mic.cancel()
    player.stop()
    review = ''
    held = ''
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
      void player.speak([t('sessions.voice.checkSession')])
    } else if (s === 'completed' && phase.value !== 'working') {
      exit()
    } else if (phase.value === 'working') {
      mic.cancel()
      if (reply.length) void speak()
      else listen()
    }
  })
  function focus() {
    if (!active.value) return
    const away = backgrounded()
    if (away) held = ''
    if (config.value?.backgroundConversation) return
    if (away) {
      mic.cancel()
      // Let the current reply finish without listening for interruptions.
      if (phase.value === 'speaking') return
      epoch++
      phase.value = 'paused'
      reply = []
    } else if (phase.value === 'speaking') {
      void mic.start()
    } else if (phase.value === 'paused') {
      phase.value = 'listening'
      listen()
    }
  }
  function key(e: KeyboardEvent) {
    if (!active.value) return
    if (e.key === 'Escape') return exit()
    if (e.type === 'keydown') {
      if (eventShortcut(e) !== 'pushToTalk') return
      if (!e.repeat && mic.state.value === 'listening') {
        held = e.code || e.key
        // A deliberate interruption must invalidate the old playback completion.
        if (phase.value === 'speaking') {
          epoch++
          player.stop()
          phase.value = 'listening'
        }
      }
    } else {
      if (!held || held !== (e.code || e.key)) return
      held = ''
      if (mic.state.value === 'listening' && mic.hasAudio()) void mic.stop()
    }
    e.preventDefault()
    e.stopPropagation()
  }
  const unsubscribe = window.agentkeeper.voice.onStop(exit)
  window.addEventListener('keydown', key, true)
  window.addEventListener('keyup', key, true)
  window.addEventListener('blur', focus)
  window.addEventListener('focus', focus)
  document.addEventListener('visibilitychange', focus)
  watch([id, agent], exit)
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
      ? t('sessions.voice.transcribing')
      : phase.value === 'review'
        ? t('sessions.voice.review', { shortcut: shortcutLabel('delivery') || t('shell.keys.enter') })
        : phase.value === 'working'
          ? t('sessions.voice.working')
          : phase.value,
  )
  return { active, auto, autoRead, label, toggle, working, exit, config }
}
