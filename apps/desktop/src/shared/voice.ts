export type EngineKind = 'os' | 'self-hosted' | 'cloud'
export type Direction = 'stt' | 'tts'
export interface EngineConfig {
  endpoint?: string
  model?: string
  voiceId?: string
  rate?: number
  language?: string
}
export interface VoiceSettings {
  sttEngineId: string
  ttsEngineId: string
  engines: Record<string, EngineConfig>
  inputDeviceId: string | null
  pushToTalkShortcut: string
  autoSendTranscripts: boolean
  backgroundConversation: boolean
  autoReadReplies: boolean
}
export interface EngineDescriptor {
  id: string
  direction: Direction
  kind: EngineKind
  label: string
  runsIn: 'main' | 'renderer'
  capabilities: {
    streamingPartials?: boolean
    streamingAudio?: boolean
    languages?: string[]
    needsApiKey: boolean
    needsEndpoint: boolean
    needsModelDownload: boolean
  }
  configFields: (keyof EngineConfig)[]
  disclosure?: string
}
export interface Voice {
  id: string
  label: string
}
export interface Model extends Voice {
  installed: boolean
}
export interface AudioChunk {
  mime: string
  bytes: ArrayBuffer
}
export interface Status {
  ok: boolean
  reason?: string
}
export interface KokoroServiceStatus {
  phase?: 'checking' | 'pulling' | 'creating' | 'starting' | 'waiting' | 'stopping'
  progress?: string
  elapsedSeconds?: number
  state: 'unavailable' | 'missing' | 'stopped' | 'running'
  busy: boolean
  message?: string
}
export interface VoiceApi {
  kokoroStatus(): Promise<KokoroServiceStatus>
  kokoroAction(action: 'setup' | 'start' | 'stop'): Promise<KokoroServiceStatus>
  resolveOutput(): Promise<{ descriptor: EngineDescriptor; cfg: EngineConfig; reason?: string }>
  synthesize(id: string, text: string, engineId: string): Promise<void>
  onAudio(cb: (data: AudioChunk & { id: string }) => void): () => void
  onStop(cb: () => void): () => void
  indicator(active: boolean): Promise<void>
  listEngines(direction: Direction): Promise<EngineDescriptor[]>
  getEngineStatus(id: string): Promise<Status>
  testEngine(id: string): Promise<Status>
  listModels(id: string): Promise<Model[]>
  listVoices(id: string): Promise<Voice[]>
  downloadModel(id: string, model: string): Promise<void>
  deleteModel(id: string, model: string): Promise<void>
  onModelProgress(cb: (percent: number) => void): () => void
  setEngineSecret(id: string, key: string): Promise<void>
  clearEngineSecret(id: string): Promise<void>
  transcribe(
    audio: ArrayBuffer,
    opts: { requestId: string; language?: string },
  ): Promise<{ text: string; reason?: string }>
  cancel(requestId: string): Promise<void>
}
