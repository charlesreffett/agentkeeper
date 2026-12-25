import type { AudioChunk, KokoroServiceStatus } from '../../shared/voice'
import { CLIENT_CAPABILITIES, CLIENT_METHODS, type DesktopWindowOp } from '../../shared/runtime-protocol'
import { t } from '../translate'
import { RemoteError } from './errors'

type Capability = (typeof CLIENT_CAPABILITIES)[keyof typeof CLIENT_CAPABILITIES]

export interface DesktopConnection {
  request(method: string, params: unknown[], options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<unknown>
}

type Lookup = (capability: Capability) => DesktopConnection | null

let lookup: Lookup = () => null
const listeners = new Set<() => void>()

export function setDesktopLookup(next: Lookup): void {
  lookup = next
}

/** Called when a client connects, leaves, or changes what it offers. */
export function notifyDesktopChanged(): void {
  for (const listener of listeners) listener()
}

export function onDesktopChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const WINDOW_TIMEOUT_MS = 20_000
const VOICE_TIMEOUT_MS = 120_000

export function windowToolsAvailable(): boolean {
  return lookup(CLIENT_CAPABILITIES.windowTools) !== null
}

export async function windowTool(op: DesktopWindowOp, ...args: unknown[]): Promise<unknown> {
  const desktop = lookup(CLIENT_CAPABILITIES.windowTools)
  if (!desktop) throw new RemoteError(503, 'No AgentKeeper window is connected to this runtime.') // i18n-ignore: agent-facing
  return desktop.request(CLIENT_METHODS.windowTool, [op, ...args], { timeoutMs: WINDOW_TIMEOUT_MS })
}

function voice(op: string, args: unknown[], signal?: AbortSignal): Promise<unknown> {
  const desktop = lookup(CLIENT_CAPABILITIES.voice)
  // Speech engines, their keys, and the local models belong to the desktop.
  if (!desktop) return Promise.reject(new RemoteError(503, t('errors.remote.voiceUnavailable')))
  return desktop.request(CLIENT_METHODS.voice, [op, ...args], { timeoutMs: VOICE_TIMEOUT_MS, ...(signal ? { signal } : {}) })
}

export const desktopVoice = {
  kokoroStatus: () => voice('kokoroStatus', []) as Promise<KokoroServiceStatus>,
  kokoroAction: (action: 'setup' | 'start' | 'stop' | 'use') => voice('kokoroAction', [action]) as Promise<KokoroServiceStatus>,
  transcribe: (audio: Uint8Array, signal: AbortSignal) => voice('transcribe', [audio], signal) as Promise<{ text: string; reason?: string }>,
  /** Pulled chunk by chunk, so a slow phone never piles audio up in either process. */
  async *synthesize(text: string, signal: AbortSignal): AsyncGenerator<AudioChunk> {
    const id = await voice('synthesizeStart', [text], signal) as string
    let finished = false
    try {
      for (;;) {
        const chunk = await voice('synthesizeNext', [id], signal) as AudioChunk | null
        if (!chunk) { finished = true; return }
        yield chunk
      }
    } finally {
      if (!finished) void voice('synthesizeCancel', [id]).catch(() => {})
    }
  },
}
