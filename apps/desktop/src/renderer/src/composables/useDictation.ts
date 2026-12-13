import { onUnmounted, ref, watch } from 'vue'
import { t } from '@/i18n'
import { useRouter, useRoute } from 'vue-router'
import { toast } from 'vue-sonner'
import capture from './capture.js?worker&url'
import { useSettingsQuery } from './useSettingsQuery'
export function useDictation(
  insert: (text: string) => void,
  onLevel?: (level: number) => void,
  onError?: () => void,
) {
  const { settings } = useSettingsQuery()
  const router = useRouter(),
    route = useRoute()
  const state = ref<'idle' | 'starting' | 'listening' | 'transcribing'>('idle')
  const level = ref(0),
    seconds = ref(0)
  let generation = 0,
    stream: MediaStream | undefined,
    context: AudioContext | undefined,
    requestId = '',
    frames: Int16Array[] = []
  function release() {
    stream?.getTracks().forEach((t) => t.stop())
    stream = undefined
    void context?.close()
    context = undefined
    level.value = 0
  }
  function cancel() {
    generation++
    release()
    frames = []
    if (requestId) void window.agentkeeper.voice.cancel(requestId)
    requestId = ''
    state.value = 'idle'
  }
  function warn(message: string) {
    toast.error(message, {
      action: { label: t('sessions.voice.settings'), onClick: () => void router.push('/settings/voice') },
    })
  }
  function fail(id: number, e: unknown) {
    if (id !== generation) return
    cancel()
    warn(String(e))
    onError?.()
  }
  async function start() {
    if (state.value !== 'idle') return
    const id = ++generation
    state.value = 'starting'
    seconds.value = 0
    try {
      const device = settings.value?.voice?.inputDeviceId
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: device ? { exact: device } : undefined,
          echoCancellation: true,
          noiseSuppression: true,
        },
      })
      if (id !== generation) {
        mic.getTracks().forEach((t) => t.stop())
        return
      }
      stream = mic
      for (const track of mic.getAudioTracks()) track.onended = () => fail(id, t('sessions.voice.micDisconnected'))
      const ctx = (context = new AudioContext())
      await ctx.audioWorklet.addModule(capture)
      if (id !== generation) return
      const node = new AudioWorkletNode(ctx, 'capture')
      node.onprocessorerror = () => fail(id, t('sessions.voice.processingFailed'))
      node.port.onmessage = ({ data }: MessageEvent<Int16Array>) => {
        if (id !== generation || state.value !== 'listening') return
        frames.push(data)
        seconds.value = Math.floor(frames.length / 50)
        level.value = Math.sqrt(data.reduce((sum, x) => sum + x * x, 0) / data.length) / 32768
        onLevel?.(level.value)
        if (frames.length >= 15000) void stop()
      }
      ctx.createMediaStreamSource(mic).connect(node).connect(ctx.destination)
      await ctx.resume()
      if (id === generation) state.value = 'listening'
    } catch (e) {
      fail(id, e)
    }
  }
  async function stop() {
    if (state.value === 'starting' || (state.value === 'listening' && !frames.length)) {
      cancel()
      return
    }
    if (state.value !== 'listening') return
    const id = generation
    state.value = 'transcribing'
    release()
    const pcm = new Int16Array(frames.length * 320)
    frames.forEach((f, i) => pcm.set(f, i * 320))
    frames = []
    try {
      requestId = crypto.randomUUID()
      const result = await window.agentkeeper.voice.transcribe(pcm.buffer, { requestId })
      if (id !== generation) return
      requestId = ''
      state.value = 'idle'
      if (result.reason) warn(result.reason)
      insert(result.text)
    } catch (e) {
      fail(id, e)
    }
  }
  function hasAudio() { return frames.length > 0 }
  function trim() {
    if (frames.length > 30) frames = frames.slice(-15)
  }
  function escape(e: KeyboardEvent) {
    if (e.key === 'Escape') cancel()
  }
  window.addEventListener('keydown', escape)
  watch(() => route?.path, cancel)
  onUnmounted(() => {
    cancel()
    window.removeEventListener('keydown', escape)
  })
  return {
    state,
    seconds,
    level,
    start,
    stop,
    cancel,
    trim,
    hasAudio,
    toggle: () => (state.value === 'idle' ? start() : stop()),
  }
}
