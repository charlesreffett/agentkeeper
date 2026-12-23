import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { isGeneralProject, type SessionTerminal, type SessionTerminalOwner } from '../shared/ipc-contract'
import { closeChatForTerminal, getActiveSession } from './agent'
import { getHarness } from './harness/index'
import { resolveHarnessEnvironment } from './harness/configuration'
import { assertChatAvailable, isNativeSession, reserveTerminal } from './session-ownership'
import { getSession, listAgentsBySession } from './session-registry'
import { spawnPty } from './terminal'
import { t } from './translate'

interface Owner {
  tab: SessionTerminal
  stop: () => void
  exited: Promise<void>
}

const owners = new Map<string, Owner>()
const idle = new Set(['idle', 'suspended', 'inactive'])

function target(id: string) {
  const session = getSession(id)
  const agents = listAgentsBySession(id)
  const agent = agents[0]
  const live = getActiveSession(id)
  const harnessId = agent?.harnessId ?? session?.harnessId
  const nativeId = agent?.sdkSessionId
  if (!session || session.agencyId || session.agencyName || session.parentSessionId || agents.length !== 1 ||
      !agent || agent.localId !== id || agent.roleId || !agent.isEntryPoint ||
      !nativeId || !harnessId || !isNativeSession(harnessId, nativeId) ||
      (live ? !idle.has(live.status) : !idle.has(session.status) || !idle.has(agent.status))) {
    throw new Error(t('errors.terminal.unavailable'))
  }
  const cwd = session.worktreePath ?? (isGeneralProject(session.projectPath) ? homedir() : session.projectPath)
  if (!isAbsolute(cwd) || !statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(t('errors.terminal.failedToSpawnTerminal', { err: cwd }))
  }
  return { nativeId, harnessId, cwd, title: session.title || (harnessId === 'codex' ? 'Codex' : 'Claude Code') }
}

async function waitForExit(done: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([done, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(t('errors.terminal.closing'))), 5000)
    })])
  } finally {
    clearTimeout(timer)
  }
}

export function terminalOwners(): SessionTerminalOwner[] {
  return Array.from(owners, ([sessionId, owner]) => ({ sessionId, ...owner.tab }))
}

export async function resumeInTerminal(sessionId: string): Promise<SessionTerminal> {
  const { nativeId, harnessId, cwd, title } = target(sessionId)
  const release = reserveTerminal(sessionId, nativeId, cwd)
  let closing: Promise<void> | undefined
  try {
    const harness = getHarness(harnessId)
    const file = harness.maintenance?.binary()
    if (!file) throw new Error(t('errors.terminal.failedToSpawnTerminal', { err: harnessId }))
    const env: Record<string, string> = { ...process.env as Record<string, string>, ...await resolveHarnessEnvironment(harness) }
    delete env.CLAUDECODE
    closing = closeChatForTerminal(sessionId, nativeId)
    await waitForExit(closing)
    const latest = target(sessionId)
    if (latest.nativeId !== nativeId || latest.harnessId !== harnessId || latest.cwd !== cwd) {
      throw new Error(t('errors.terminal.unavailable'))
    }

    let resolveExit!: () => void
    const exited = new Promise<void>(resolve => { resolveExit = resolve })
    const { id, pty } = spawnPty({
      file, args: [harnessId === 'codex' ? 'resume' : '--resume', nativeId], cwd, env,
      discardOnExit: true,
      onExit: () => {
        owners.delete(sessionId)
        release()
        resolveExit()
      },
    })
    const tab = { id, title, cwd }
    owners.set(sessionId, { tab, stop: () => pty.kill(), exited })
    return tab
  } catch (error) {
    if (closing) void closing.then(release, release)
    else release()
    throw error
  }
}

export async function resumeInChat(sessionId: string): Promise<void> {
  const owner = owners.get(sessionId)
  if (!owner) {
    assertChatAvailable(sessionId)
    return
  }
  // Sending a signal is not proof that the writer has exited. Even on
  // timeout, only the PTY exit callback can release the reservation.
  owner.stop()
  await waitForExit(owner.exited)
}
