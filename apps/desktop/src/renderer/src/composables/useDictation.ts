import { onUnmounted, ref, watch } from 'vue'
import { t } from '@/i18n'
import { useRouter, useRoute } from 'vue-router'
import { toast } from 'vue-sonner'
import capture from './capture.js?worker&url'
import { useSettingsQuery } from './useSettingsQuery'

const VOICED = 0.01
const PAUSE = 15
// Frames are 20 ms. `settle` bounds how much audio one preview repeats.
const PREVIEW = { step: 35, settle: 400, limit: 750 }
// Cloud requests are billed, so previews there send each phrase only once.
const CLOUD_PREVIEW = { step: 100, settle: 100, limit: 300 }

export interface LiveDictation {
  /** Everything heard so far. Each call replaces the previous one. */
  preview: (text: string) => void
  /** Listening ended without a final transcript; the last preview stands. */
  end?: () => void
  /** The user backed out, so the preview should be removed. */
  discard?: () => void
}

function join(frames: Int16Array[]) {
  const pcm = new Int16Array(frames.length * 320)
  frames.forEach((f, i) => pcm.set(f, i * 320))
  return pcm.buffer
}

export function useDictation(
  insert: (text: string) => void,
  onLevel?: (level: number) => void,
  onError?: () => void,
  live?: LiveDictation,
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
  let previewId = '',
    settled = '',
    windowStart = 0,
    previewedTo = 0,
    voicedAt = -1,
    failures = 0,
    cloud = false
  function resetPreview() {
    if (previewId) void window.agentkeeper.voice.cancel(previewId)
    previewId = settled = ''
    windowStart = previewedTo = failures = 0
    voicedAt = -1
  }
  async function refreshPreview(id: number) {
    const end = frames.length
    if (level.value > VOICED) voicedAt = end - 1
    if (!live || previewId || failures >= 3) return
    // Speech models invent words for silence, so start at the first sound.
    if (voicedAt < windowStart) {
      windowStart = Math.max(windowStart, end - PAUSE)
      return
    }
    const { step, settle, limit } = cloud ? CLOUD_PREVIEW : PREVIEW
    const length = end - windowStart
    const settles = length >= limit || (length >= settle && end - voicedAt > PAUSE)
    if (cloud ? !settles : length < 50 || end - previewedTo < step || (voicedAt < previewedTo && !settles)) return
    const request = (previewId = crypto.randomUUID())
    previewedTo = end
    try {
      const { text } = await window.agentkeeper.voice.transcribe(join(frames.slice(windowStart, end)), {
        requestId: request,
      })
      if (id !== generation || request !== previewId) return
      failures = 0
      const heard = [settled, text].filter(Boolean).join(' ')
      if (settles) {
        settled = heard
        windowStart = end
      }
      if (heard) live.preview(heard)
    } catch {
      // The final transcription reports errors; a missed preview is harmless.
      if (request === previewId) failures++
    } finally {
      if (request === previewId) previewId = ''
    }
  }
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
    resetPreview()
    frames = []
    if (requestId) void window.agentkeeper.voice.cancel(requestId)
    requestId = ''
    state.value = 'idle'
    live?.end?.()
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
      if (live) {
        const engines = await window.agentkeeper.voice.listEngines('stt')
        if (id !== generation) return
        cloud = engines.find((e) => e.id === settings.value?.voice?.sttEngineId)?.kind === 'cloud'
      }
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
        else void refreshPreview(id)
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
    resetPreview()
    const pcm = join(frames)
    frames = []
    try {
      requestId = crypto.randomUUID()
      const result = await window.agentkeeper.voice.transcribe(pcm, { requestId })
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
    if (e.key !== 'Escape') return
    live?.discard?.()
    cancel()
  }
  window.addEventListener('keydown', escape)
  watch(() => route?.path, () => cancel())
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
