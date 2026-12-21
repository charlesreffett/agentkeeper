import type { VoiceSettings, EngineConfig } from './voice'
export function normalizeVoice(v?: Partial<VoiceSettings>): VoiceSettings {
  const engines: Record<string, EngineConfig> = {}
  for (const [id, c] of Object.entries(v?.engines ?? {})) {
    if (!c || !/^[-a-z0-9]+$/.test(id)) continue
    const clean: EngineConfig = {}
    for (const k of ['model', 'language', 'voiceId', 'endpoint'] as const) {
      const value = c[k]
      if (typeof value !== 'string') continue
      if (k === 'endpoint') {
        try {
          const u = new URL(value)
          if (u.username || u.password || u.search || u.hash || !['http:', 'https:'].includes(u.protocol))
            continue
        } catch {
          continue
        }
      }
      clean[k] = value
    }
    if (typeof c.rate === 'number' && c.rate >= 0.5 && c.rate <= 2) clean.rate = c.rate
    engines[id] = clean
  }
  engines.kokoro = {
    endpoint: 'http://127.0.0.1:8880/v1',
    model: 'kokoro',
    voiceId: 'af_bella',
    ...engines.kokoro,
  }
  return {
    engines,
    autoSendTranscripts: v?.autoSendTranscripts === true,
    backgroundConversation: v?.backgroundConversation === true,
    autoReadReplies: v?.autoReadReplies === true,
    inputDeviceId: typeof v?.inputDeviceId === 'string' ? v.inputDeviceId : null,
    pushToTalkShortcut: v?.pushToTalkShortcut === 'Control+Space' ? 'Control+Space' : 'Alt+Space',
    sttEngineId: typeof v?.sttEngineId === 'string' ? v.sttEngineId : 'local-whisper',
    ttsEngineId: typeof v?.ttsEngineId === 'string' ? v.ttsEngineId : 'os-speech',
  }
}
