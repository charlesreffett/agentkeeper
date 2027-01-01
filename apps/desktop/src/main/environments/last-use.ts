import { IPC_CHANNELS } from '../../shared/ipc-contract'
import type { RUNTIME_CHANNEL_KEYS } from '../../shared/runtime-protocol'
import type { RuntimeTopic } from '../runtime/events'

/** Events that mean an agent, a terminal, or a project action did something. */
const USE_TOPICS: ReadonlySet<RuntimeTopic> = new Set<RuntimeTopic>([
  'session.event', 'session.status', 'approvals.changed', 'terminal.data', 'projectActions.run', 'projectActions.output',
])

/**
 * Requests a client only sends because a person did something. Everything
 * that is also polled, refetched after a reconnect, or saved in the background
 * stays out, or a window left open would keep a machine running.
 */
const PERSON_CHANNEL_KEYS = [
  'workflowsConfigure', 'workflowsDecide', 'workflowsCancel', 'workflowsStart', 'harnessUpdatesRun',
  'projectsAdd', 'projectsRemove', 'projectsReorder', 'projectsSetPinnedBranches', 'projectsRename', 'projectsUpdate', 'projectsCreate', 'projectsClone',
  'projectsBrowseFolders', 'sessionsSearchMessages', 'fsSearchFiles',
  'sessionStart', 'sessionInput', 'sessionSteerInput', 'sessionRemoveQueued', 'sessionSteerQueued', 'sessionUpdateQueued', 'sessionSendQueuedNow',
  'sessionInterrupt', 'sessionTerminate',
  'taskCleanupExecute', 'worktreesCreate', 'worktreesRemove',
  'rolesSave', 'rolesRemove', 'rolesGenerate', 'agenciesSave', 'agenciesRemove', 'agenciesStart', 'agenciesResume', 'agenciesSetFallbackModel',
  'skillsInstall', 'skillsRemove', 'skillsRemoveMany', 'skillsAdopt', 'skillsGenerate', 'skillsSave',
  'commandsGenerate', 'commandsSave', 'commandsRemove', 'commandsAdopt',
  'sessionsResumeInTerminal', 'sessionsResumeInChat', 'sessionsResume', 'sessionsReopen', 'sessionsDeletePersisted', 'sessionsSaveContext',
  'sessionsSetModel', 'sessionsSetResponseLanguage', 'sessionsSetEffort', 'sessionsSetPermissionMode',
  'sessionsSetUsageLimitAutoContinue', 'sessionsContinueAfterUsageLimit', 'sessionsDismissError', 'sessionsAddAgent', 'sessionsReconnectMcp', 'sessionsEditAndRerun', 'sessionsUndoEditAndRerun',
  'reviewNotesAdd', 'reviewNotesStatus', 'reviewNotesCompose', 'diffsRevert',
  'gitStageFiles', 'gitUnstageFiles', 'gitCommit', 'gitPush', 'gitPull', 'gitCreateBranch', 'gitSwitchBranch', 'gitSwitchBranchCreate', 'gitSuggestCommits', 'gitPushForPullRequest', 'gitSuggestPullRequest',
  'plansCreate', 'plansUpdate', 'plansDelete', 'policySave', 'policyAddRule', 'policyTest',
  'projectActionsSaveFile', 'projectActionsTrust', 'projectActionsRevokeTrust', 'projectActionsRun', 'projectActionsCancel',
  'approvalsDecide', 'terminalCreate', 'terminalSendInput', 'terminalKill',
  'harnessConfigSet', 'harnessConfigSecretSet', 'harnessConfigSecretDelete', 'harnessAuthAction',
] as const satisfies readonly (typeof RUNTIME_CHANNEL_KEYS)[number][]

// Monotonic, so a clock change is not idle time, and neither is a machine
// that was frozen: on Linux this clock stands still meanwhile.
let lastUse = performance.now()

export function noteUse(): void {
  lastUse = performance.now()
}

export function msSinceUse(): number {
  return Math.max(0, Math.round(performance.now() - lastUse))
}

export function noteUseOfEvent({ topic }: { topic: RuntimeTopic }): void {
  if (USE_TOPICS.has(topic)) noteUse()
}

/** Makes the calls a person causes count, whichever client sends them. */
export function countUse(handlers: Map<string, (...args: never[]) => unknown>): void {
  for (const key of PERSON_CHANNEL_KEYS) {
    const channel = IPC_CHANNELS[key]
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`No handler for ${channel}`) // i18n-ignore: programming error
    handlers.set(channel, (...args) => {
      noteUse()
      return handler(...args)
    })
  }
}
