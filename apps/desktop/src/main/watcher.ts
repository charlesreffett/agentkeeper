import { LOCAL_RUNTIME_ID, runtimeRef } from '../shared/runtime-identity'
import chokidar, { type FSWatcher } from 'chokidar'
import { webContents } from 'electron'
import path from 'node:path'
import { IPC_CHANNELS } from '../shared/ipc-contract.js'
import type { GitStatusChangedEvent, GitBranchChangedEvent, FsChangedEvent } from '../shared/ipc-contract.js'
import { invalidateFileList } from './fs-search.js'

interface WatchEntry {
  gitWatcher: FSWatcher
  fsWatcher: FSWatcher
  // Keyed by webContentsId → active watchStart count. Refcounted because a
  // single renderer can hold multiple independent subscriptions (AppHeader +
  // GitChanges); one stop must not tear down the watcher the other still needs.
  subscribers: Map<number, number>
  gitDebounceTimer: ReturnType<typeof setTimeout> | null
  branchDebounceTimer: ReturnType<typeof setTimeout> | null
  fsDebounceTimer: ReturnType<typeof setTimeout> | null
}

const entries = new Map<string, WatchEntry>()

export function startWatching(projectPath: string, webContentsId: number): void {
  const existing = entries.get(projectPath)
  if (existing) {
    existing.subscribers.set(webContentsId, (existing.subscribers.get(webContentsId) ?? 0) + 1)
    return
  }

  const gitWatcher = chokidar.watch(
    [
      path.join(projectPath, '.git', 'index'),
      path.join(projectPath, '.git', 'HEAD'),
      path.join(projectPath, '.git', 'refs'),
    ],
    { persistent: true, ignoreInitial: true, awaitWriteFinish: false },
  )

  const fsWatcher = chokidar.watch(projectPath, {
    persistent: true,
    ignoreInitial: true,
    ignored: [
      /(^|[/\\])\.git([/\\]|$)/,
      /(^|[/\\])node_modules([/\\]|$)/,
      /(^|[/\\])(dist|build|\.next|\.nuxt|out)([/\\]|$)/,
    ],
    awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
    depth: 6,
  })

  const entry: WatchEntry = {
    gitWatcher,
    fsWatcher,
    subscribers: new Map([[webContentsId, 1]]),
    gitDebounceTimer: null,
    branchDebounceTimer: null,
    fsDebounceTimer: null,
  }
  entries.set(projectPath, entry)

  gitWatcher.on('all', (_event, filePath) => {
    scheduleGitEmit(projectPath)
    if (String(filePath).endsWith(path.sep + 'HEAD') || String(filePath).endsWith('/HEAD')) {
      scheduleBranchEmit(projectPath)
    }
  })
  fsWatcher.on('all', () => scheduleFsEmit(projectPath))
}

export function stopWatching(projectPath: string, webContentsId: number): void {
  const entry = entries.get(projectPath)
  if (!entry) return
  const count = entry.subscribers.get(webContentsId)
  if (count === undefined) return
  if (count <= 1) {
    entry.subscribers.delete(webContentsId)
  } else {
    entry.subscribers.set(webContentsId, count - 1)
  }
  if (entry.subscribers.size === 0) {
    closeEntry(projectPath, entry)
  }
}

export function removeSubscriber(webContentsId: number): void {
  for (const [projectPath, entry] of entries) {
    if (entry.subscribers.has(webContentsId)) {
      entry.subscribers.delete(webContentsId)
      if (entry.subscribers.size === 0) {
        closeEntry(projectPath, entry)
      }
    }
  }
}

export function stopAllWatchers(): void {
  for (const [projectPath, entry] of entries) {
    closeEntry(projectPath, entry)
  }
}

function closeEntry(projectPath: string, entry: WatchEntry): void {
  if (entry.gitDebounceTimer !== null) clearTimeout(entry.gitDebounceTimer)
  if (entry.branchDebounceTimer !== null) clearTimeout(entry.branchDebounceTimer)
  if (entry.fsDebounceTimer !== null) clearTimeout(entry.fsDebounceTimer)
  entry.gitWatcher.close()
  entry.fsWatcher.close()
  entries.delete(projectPath)
}

function scheduleGitEmit(projectPath: string): void {
  const entry = entries.get(projectPath)
  if (!entry) return
  if (entry.gitDebounceTimer !== null) clearTimeout(entry.gitDebounceTimer)
  entry.gitDebounceTimer = setTimeout(() => {
    entry.gitDebounceTimer = null
    emitToSubscribers(entry, IPC_CHANNELS.gitStatusChanged, { projectPath: runtimeRef(LOCAL_RUNTIME_ID, projectPath) } as GitStatusChangedEvent)
  }, 250)
}

function scheduleBranchEmit(projectPath: string): void {
  const entry = entries.get(projectPath)
  if (!entry) return
  if (entry.branchDebounceTimer !== null) clearTimeout(entry.branchDebounceTimer)
  entry.branchDebounceTimer = setTimeout(() => {
    entry.branchDebounceTimer = null
    emitToSubscribers(entry, IPC_CHANNELS.gitBranchChanged, { projectPath: runtimeRef(LOCAL_RUNTIME_ID, projectPath) } as GitBranchChangedEvent)
  }, 250)
}

function scheduleFsEmit(projectPath: string): void {
  const entry = entries.get(projectPath)
  if (!entry) return
  if (entry.fsDebounceTimer !== null) clearTimeout(entry.fsDebounceTimer)
  entry.fsDebounceTimer = setTimeout(() => {
    entry.fsDebounceTimer = null
    invalidateFileList(projectPath)
    emitToSubscribers(entry, IPC_CHANNELS.fsChanged, { projectPath: runtimeRef(LOCAL_RUNTIME_ID, projectPath) } as FsChangedEvent)
  }, 400)
}

function emitToSubscribers(entry: WatchEntry, channel: string, payload: unknown): void {
  for (const id of entry.subscribers.keys()) {
    const wc = webContents.fromId(id)
    if (wc && !wc.isDestroyed()) {
      wc.send(channel, payload)
    } else {
      entry.subscribers.delete(id)
    }
  }
}
