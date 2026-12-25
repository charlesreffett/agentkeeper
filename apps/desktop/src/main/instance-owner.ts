import { readlinkSync } from 'node:fs'
import path from 'node:path'
import { LOCK_FILE, readRuntimeLock, runtimeDirectory } from '@agentkeeper/runtime'

/** The pid Chromium records in its single-instance lock, a symlink to `<host>-<pid>` (macOS and Linux). */
export function instanceOwnerPid(userData: string): number | null {
  try {
    const pid = Number(/-(\d+)$/.exec(readlinkSync(path.join(userData, 'SingletonLock')))?.[1])
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

export function describeInstanceOwner(userData: string): string {
  const pid = instanceOwnerPid(userData)
  const runtime = pid ? null : readRuntimeLock(path.join(runtimeDirectory(userData), LOCK_FILE))
  const owner = pid ? ` (pid ${pid})` : runtime ? ` (its runtime is pid ${runtime.pid})` : '' // i18n-ignore: terminal output for developers
  return `[startup] Another AgentKeeper${owner} already uses the data folder ${userData}, so this one exits. Quit it first, or set AGENTKEEPER_USER_DATA_DIR to another folder to run both.` // i18n-ignore: terminal output for developers
}
