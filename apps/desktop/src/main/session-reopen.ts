import type { HistoricalSessionSource } from '../shared/ipc-contract'
import { getRawSqlite } from './db/index'
import { assertChatAvailable, isNativeSession, nativeKey } from './session-ownership'
import * as registry from './session-registry'
import { listSessions, nativeSessionSummary } from './sessions'
import { t } from './translate'

export async function reopenHistoricalSession(id: string, source: HistoricalSessionSource): Promise<void> {
  const { sdkSessionId, projectPath, harnessId } = source
  const native = source.native === true
  if (native && !isNativeSession(harnessId, sdkSessionId)) {
    throw new Error(t('errors.ipc.theOriginalConversationIsUnavailable'))
  }
  const summary = native
    ? await nativeSessionSummary(projectPath, sdkSessionId, harnessId)
    : (await listSessions(projectPath)).find(s => s.id === sdkSessionId && s.harnessId === harnessId)
  if (!summary?.messageCount || summary.id !== sdkSessionId || summary.harnessId !== harnessId) {
    throw new Error(t('errors.ipc.theOriginalConversationIsUnavailable'))
  }

  // Recheck ownership after the asynchronous transcript read, in the same
  // transaction that creates both rows. Two windows may reopen concurrently.
  getRawSqlite().transaction(() => {
    if (native) assertChatAvailable(nativeKey(sdkSessionId))
    const tracked = native ? registry.tracksNativeSession(sdkSessionId)
      : registry.listTrackedSdkIds(projectPath).includes(sdkSessionId)
    if (tracked || registry.getSession(id) || registry.getAgent(id)) {
      throw new Error(t('errors.ipc.openTheExistingTrackedSessionInstead'))
    }
    const common = { localId: id, harnessId, initialPrompt: summary.firstUserMessage ?? '', model: summary.model,
      status: 'idle' as const, startedAt: summary.startedAt, lastActivityAt: Date.now() }
    registry.registerSession({ ...common, projectPath, worktreePath: null, branch: summary.gitBranch,
      title: null, effort: null, permissionMode: null, agencyId: null, agencyScope: null, agencyName: null,
      lastUserMessageAt: null, workItem: null, planState: null })
    registry.registerAgent({ ...common, sessionLocalId: id, sdkSessionId: native ? sdkSessionId : null,
      roleId: null, roleName: null, roleInstanceIndex: null, isEntryPoint: true })
    if (!native) registry.updateAgent(id, { transcriptHistory: [{ harnessId, sdkSessionId }] })
  })()
}
