import { defineStore } from 'pinia'
import { ref } from 'vue'
import { runtimeOf } from '@shared/runtime-identity'
import { toast } from 'vue-sonner'
import { historyCursor, readOlder } from '@/lib/transcriptPages'
import { t } from '@/i18n'
import { useRuntimesStore } from './runtimes'
import { useSessionStore } from './sessions'
import { useTerminalStore } from './terminalStore'
import { useRightPanelStore } from './rightPanel'

type Owner = { sessionId: string; id: string; title: string; cwd: string }

export const useTerminalSessions = defineStore('terminalSessions', () => {
  const owners = ref<Owner[]>([])
  const pending = ref(new Set<string>())
  const sessions = useSessionStore()
  const runtimes = useRuntimesStore()
  const tabs = useTerminalStore()
  const rail = useRightPanelStore()
  let revision = 0

  function owner(sessionId: string) {
    return owners.value.find(o => o.sessionId === sessionId)
  }

  function show(o: Owner) {
    tabs.attachPty(o.id, o.title)
    rail.reveal('terminal', o.sessionId)
  }

  async function release(o: Owner) {
    const tab = tabs.tabs.find(tab => tab.ptyId === o.id)
    if (tab) tabs.removeTab(tab.key)
    const s = sessions.getSession(o.sessionId)
    const agent = s?.agents[0]
    if (!s || !agent?.sdkSessionId || s.agents.length !== 1) return
    const id = agent.sdkSessionId
    const count = s.events.length
    const page = await readOlder(historyCursor(agent, s.worktreePath ?? s.projectPath)).catch(() => null)
    if (owner(o.sessionId) || agent.sdkSessionId !== id || s.status === 'running' || s.events.length !== count) return
    if (!page?.events.length) {
      toast.warning(t('sessions.continuity.missing'))
      return
    }
    const { events, cursor } = page
    s.older = { [agent.localId]: cursor }
    s.agentEvents[agent.localId] = events
    s.events = [...events]
    s.lastActivityAt = Date.now()
  }

  // Main owns the PTY. Reconcile after a reload and when the CLI exits on its own.
  async function sync() {
    const ticket = ++revision
    const answers = await Promise.all(runtimes.connected.map(async ({ id }) =>
      ({ id, owners: await window.agentkeeper.sessions.terminalOwners(id).catch(() => null) })))
    if (ticket !== revision) return
    // A runtime that did not answer still owns the terminals it had.
    const answered = new Set(answers.filter(a => a.owners).map(a => a.id))
    const current = [
      ...owners.value.filter(o => !answered.has(runtimeOf(o.sessionId)) && runtimes.byId.has(runtimeOf(o.sessionId))),
      ...answers.flatMap(a => a.owners ?? []),
    ]
    const ended = owners.value.filter(o => !current.some(c => c.id === o.id))
    owners.value = current
    await Promise.all(ended.map(async o => {
      pending.value.add(o.sessionId)
      try { await release(o) } finally { pending.value.delete(o.sessionId) }
    }))
  }

  async function handoff(sessionId: string, toChat: boolean) {
    if (pending.value.has(sessionId)) return false
    const existing = owner(sessionId)
    if (existing && !toChat) { show(existing); return true }
    if (!window.confirm(t(toChat ? 'sessions.continuity.stop' : 'sessions.continuity.start'))) return false
    pending.value.add(sessionId)
    revision++
    try {
      if (toChat) {
        await window.agentkeeper.sessions.resumeInChat(sessionId)
        await sync()
      } else {
        const tab = await window.agentkeeper.sessions.resumeInTerminal(sessionId)
        const o = { ...tab, sessionId }
        revision++
        owners.value = [...owners.value.filter(entry => entry.sessionId !== sessionId), o]
        show(o)
      }
      return true
    } catch (error) {
      toast.error(String(error))
      return false
    } finally {
      pending.value.delete(sessionId)
    }
  }

  return { owners, pending, owner, show, handoff, sync }
})
