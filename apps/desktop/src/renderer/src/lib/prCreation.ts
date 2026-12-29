import { reactive } from 'vue'
import type { PluginRecord, ProjectRemote, PullRequestSuggestion } from '@shared/ipc-contract'
import type { RuntimeId } from '@shared/runtime-identity'
import { ipcErrorMessage } from './ipcError'
import { createPR, type Link, type Target } from './prFeedback'

/** `ready`, or what has to happen on the project's machine first. `server`: its AgentKeeper is too old. */
export type CreationState = 'ready' | 'install' | 'enable' | 'update' | 'server'
export type CreationTarget = Target & { state: CreationState; plugin: string }

function creationState(plugin: PluginRecord | undefined): CreationState {
  if (!plugin || plugin.runtimeState === 'missing') return 'install'
  if (plugin.runtimeState === 'unsupported') return 'server'
  if (plugin.pullRequestProvider) return plugin.pullRequestCreate ? 'ready' : plugin.pullRequestCreate === undefined ? 'server' : 'update'
  return plugin.enabled && plugin.status === 'active' ? 'update' : 'enable'
}

/** The repositories a pull request could go to, including GitHub ones whose plugin is not ready for it. */
export function creationTargets(remotes: ProjectRemote[], plugins: readonly PluginRecord[], runtimeId: RuntimeId): CreationTarget[] {
  const targets = new Map<string, CreationTarget>()
  for (const { provider, repository } of remotes) {
    if (!provider || !repository) continue
    const plugin = plugins.find(({ id }) => id === provider)
    // Only GitHub is known to have a plugin that can do this.
    if (provider !== 'github' && !plugin?.pullRequestProvider) continue
    const key = `${provider}:${repository}`
    if (!targets.has(key)) targets.set(key, { runtimeId, provider, repo: repository, state: creationState(plugin), plugin: plugin?.name ?? 'GitHub' })
  }
  return [...targets.values()]
}

export interface PullRequestDraft {
  /** null until the user changes the suggested base. */
  base: string | null
  title: string
  body: string
  draft: boolean
  phase: 'idle' | 'pushing' | 'creating'
  suggesting: boolean
  /** The last suggestion put in the fields, to tell it from the user's own text. */
  applied: PullRequestSuggestion | null
  /** A suggestion the user's text kept out of a field. */
  offered: PullRequestSuggestion | null
  error: string
}

// Outside the component, so text and a running request survive switching sessions.
const drafts = new Map<string, PullRequestDraft>()

export function draftOf(sessionId: string): PullRequestDraft {
  const saved = drafts.get(sessionId)
  if (saved) return saved
  const draft = reactive<PullRequestDraft>({ base: null, title: '', body: '', draft: false, phase: 'idle', suggesting: false, applied: null, offered: null, error: '' })
  drafts.set(sessionId, draft)
  return draft
}

export function applySuggestion(draft: PullRequestDraft, suggestion: PullRequestSuggestion, replace = false): void {
  let kept = false
  for (const field of ['title', 'body'] as const) {
    if (replace || !draft[field].trim() || draft[field] === draft.applied?.[field]) draft[field] = suggestion[field]
    else kept = true
  }
  draft.applied = suggestion
  draft.offered = kept ? suggestion : null
}

export async function suggest(draft: PullRequestDraft, source: { workspace: string; sessionId: string; base: string }): Promise<void> {
  if (draft.suggesting) return
  draft.suggesting = true
  draft.error = ''
  try {
    applySuggestion(draft, await window.agentkeeper.git.suggestPullRequest(source.workspace, source.sessionId, source.base))
  } catch (error) {
    draft.error = ipcErrorMessage(error)
  } finally {
    draft.suggesting = false
  }
}

/** Pushes and creates. A push that already went through is repeated harmlessly on a retry. Resolves with null after a failure, which `draft.error` explains. */
export async function submit(
  draft: PullRequestDraft,
  { sessionId, workspace, branch, base, target }: { sessionId: string; workspace: string; branch: string; base: string; target: Target },
): Promise<Omit<Link, 'runtimeId'> | null> {
  if (draft.phase !== 'idle') return null
  const { title, body } = draft
  const asDraft = draft.draft
  draft.phase = 'pushing'
  draft.error = ''
  try {
    const { repository } = await window.agentkeeper.git.pushForPullRequest(workspace, branch, base, target.provider)
    draft.phase = 'creating'
    const { number } = await createPR(target, {
      ...(repository && repository !== target.repo ? { headRepo: repository } : {}),
      headBranch: branch, baseBranch: base, title: title.trim(), body, draft: asDraft,
    })
    drafts.delete(sessionId)
    return { provider: target.provider, repo: target.repo, number }
  } catch (error) {
    draft.error = ipcErrorMessage(error)
    return null
  } finally {
    draft.phase = 'idle'
  }
}
