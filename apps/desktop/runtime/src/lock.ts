import fs from 'node:fs'

export interface RuntimeLockInfo {
  pid: number
  socketPath: string
  version: string
  startedAt: number
}

export class RuntimeLockedError extends Error {
  override name = 'RuntimeLockedError'
  constructor(readonly holder: RuntimeLockInfo) {
    super(`Another AgentKeeper runtime (pid ${holder.pid}) already owns this data folder`)
  }
}

export interface RuntimeLock {
  readonly info: RuntimeLockInfo
  release(): void
}

export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function parse(text: string): RuntimeLockInfo | null {
  try {
    const value = JSON.parse(text) as Partial<RuntimeLockInfo>
    if (typeof value.pid !== 'number' || typeof value.socketPath !== 'string') return null
    return { pid: value.pid, socketPath: value.socketPath, version: String(value.version ?? ''), startedAt: Number(value.startedAt ?? 0) }
  } catch {
    return null
  }
}

/** The live runtime that holds the lock, or null when there is none. */
export function readRuntimeLock(file: string): RuntimeLockInfo | null {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const info = parse(text)
  return info && processAlive(info.pid) ? info : null
}

/**
 * One runtime per data folder: SQLite has a single writer. The lock names
 * the owner's pid and socket so a client can attach to a runtime that is
 * already running instead of starting a second one.
 */
export function acquireRuntimeLock(file: string, info: RuntimeLockInfo): RuntimeLock {
  for (let attempt = 0; attempt < 3; attempt++) {
    let fd: number
    try {
      fd = fs.openSync(file, 'wx', 0o600)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const holder = readRuntimeLock(file)
      if (holder && holder.pid !== process.pid) throw new RuntimeLockedError(holder)
      // A dead owner, or our own pid reused after a crash.
      fs.rmSync(file, { force: true })
      continue
    }
    try {
      fs.writeSync(fd, JSON.stringify(info))
    } finally {
      fs.closeSync(fd)
    }
    let released = false
    return {
      info,
      release() {
        if (released) return
        released = true
        const current = (() => { try { return parse(fs.readFileSync(file, 'utf8')) } catch { return null } })()
        if (current?.pid === info.pid && current.startedAt === info.startedAt) fs.rmSync(file, { force: true })
      },
    }
  }
  throw new Error(`Could not acquire runtime lock ${file}`)
}
