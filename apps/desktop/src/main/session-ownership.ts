import { t } from './translate'

// Reserve both the AgentKeeper row and the native transcript. A direct
// session start can resume the same transcript under a different local id.
const terminal = new Set<string>()
const workspaces = new Map<string, string>()
export function terminalWorkspaces(): ReadonlyMap<string, string> {
  return workspaces
}

const writers = new Map<string, number>()

export function nativeKey(id: string): string {
  return 'sdk:' + id.toLowerCase()
}

export function assertChatAvailable(id: string): void {
  if (terminal.has(id)) throw new Error(t('errors.terminal.inUse'))
}

export async function withChatWriter<T>(ids: string[], run: () => Promise<T>): Promise<T> {
  ids.forEach(assertChatAvailable)
  for (const id of ids) writers.set(id, (writers.get(id) ?? 0) + 1)
  try {
    return await run()
  } finally {
    for (const id of ids) {
      const remaining = writers.get(id)! - 1
      if (remaining) writers.set(id, remaining)
      else writers.delete(id)
    }
  }
}

export function reserveTerminal(id: string, nativeId: string, cwd: string): () => void {
  const keys = [id, nativeKey(nativeId)]
  keys.forEach(assertChatAvailable)
  if (keys.some(key => writers.has(key))) throw new Error(t('errors.terminal.unavailable'))
  keys.forEach(key => terminal.add(key))
  workspaces.set(id, cwd)
  return () => {
    workspaces.delete(id)
    keys.forEach(key => terminal.delete(key))
  }
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export function isNativeSession(harnessId: string | undefined | null, nativeId: string): boolean {
  return (harnessId === 'claude-code' || harnessId === 'codex') && typeof nativeId === 'string' && uuid.test(nativeId)
}
