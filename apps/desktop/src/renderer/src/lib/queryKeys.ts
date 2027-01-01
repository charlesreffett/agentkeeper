import type { DiffSource } from '@shared/diffs'
import { isRuntimeRef, runtimeOf, type RuntimeId } from '@shared/runtime-identity'

/**
 * Starts with the runtime that owns the data, so `[runtimeId]` matches
 * everything of one runtime. The ref stays whole after it. A query without an
 * entity yet is disabled and shares the `none` key.
 */
function of(ref: string | null | undefined, ...rest: readonly unknown[]) {
  return [ref && isRuntimeRef(ref) ? runtimeOf(ref) : 'none', ...rest] as const
}

// Data the desktop itself owns.
const client = 'client'

export const queryKeys = {
  runtime: { all: (runtimeId: RuntimeId) => [runtimeId] as const },
  machineLinks: (runtimeId: RuntimeId) => [runtimeId, 'machineLinks'] as const,
  workflows: {
    overview: (path: string) => of(path, 'workflows', path),
    gates: (runtimeId: RuntimeId) => [runtimeId, 'workflowGates'] as const,
  },
  reviewNotes: { list: (session: string) => of(session, 'reviewNotes', session) },
  diffs: {
    all: (worktree: string) => of(worktree, 'diffs', worktree),
    source: (worktree: string, source: DiffSource) => of(worktree, 'diffs', worktree, 'source', source),
    turns: (worktree: string) => of(worktree, 'diffs', worktree, 'turns'),
    commits: (worktree: string) => of(worktree, 'diffs', worktree, 'commits'),
  },
  voice: (...parts: string[]) => [client, 'voice', ...parts] as const,
  pricing: {
    table: (runtimeId: RuntimeId) => [runtimeId, 'pricing', 'table'] as const,
  },
  models: {
    all: (runtimeId: RuntimeId) => [runtimeId, 'models'] as const,
    list: (runtimeId: RuntimeId, harnessId?: string) => [runtimeId, 'models', 'list', harnessId ?? ''] as const,
  },
  settings: {
    client: () => [client, 'settings', 'app'] as const,
    runtime: (runtimeId: RuntimeId) => [runtimeId, 'settings'] as const,
  },
  agencies: {
    list: (scope: string) => of(scope, 'agencies', 'list', scope),
    union: (runtimeId: RuntimeId, paths: string) => [runtimeId, 'agencies', 'union', paths] as const,
  },
  roles: {
    list: (scope: string) => of(scope, 'roles', 'list', scope),
    union: (runtimeId: RuntimeId, paths: string) => [runtimeId, 'roles', 'union', paths] as const,
  },
  skills: {
    all: (runtimeId: RuntimeId) => [runtimeId, 'skills'] as const,
    union: (runtimeId: RuntimeId, paths: string) => [runtimeId, 'skills', 'union', paths] as const,
  },
  commands: {
    all: (runtimeId: RuntimeId) => [runtimeId, 'commands'] as const,
    union: (runtimeId: RuntimeId, paths: string) => [runtimeId, 'commands', 'union', paths] as const,
  },
  projects: {
    list: (runtimeId: RuntimeId) => [runtimeId, 'projects', 'list'] as const,
    folders: (runtimeId: RuntimeId | null, path: string, filter: string) => [runtimeId, 'projects', 'folders', path, filter] as const,
    pinnedBranches: (projectPath: string) => of(projectPath, 'projects', 'pinnedBranches', projectPath),
  },
  files: {
    content: (rootPath: string, path: string) => of(rootPath, 'files', 'content', rootPath, path),
    search: (rootPath: string, query: string) => of(rootPath, 'files', 'search', rootPath, query),
  },
  git: {
    isRepo: (projectPath: string) => of(projectPath, 'git', 'isRepo', projectPath),
    branches: (projectPath: string) => of(projectPath, 'git', 'branches', projectPath),
  },
  sessions: {
    assignmentActivity: (parentId: string | undefined) => of(parentId, 'sessions', 'assignmentActivity', parentId),
    /** Reads transcripts already loaded from every runtime. */
    search: (query: string, ids: string[]) => [client, 'sessions', 'search', query, ids] as const,
    persisted: (scope: string) => of(scope, 'sessions', 'persisted', scope),
    historical: (scope: string) => of(scope, 'sessions', 'historical', scope),
    trackedSdkIds: (scope: string) => of(scope, 'sessions', 'trackedSdkIds', scope),
    subagent: (agentLocalId: string, toolUseId: string) => of(agentLocalId, 'sessions', 'subagent', agentLocalId, toolUseId),
  },
  stats: {
    all: (runtimeId: RuntimeId) => [runtimeId, 'stats', 'all'] as const,
  },
  usage: {
    all: (runtimeId: RuntimeId) => [runtimeId, 'usage'] as const,
    summary: (runtimeId: RuntimeId, request: { rangeDays: number; groupBy: string; projectPath: string | null }) =>
      [runtimeId, 'usage', 'summary', request.rangeDays, request.groupBy, request.projectPath] as const,
    retention: (runtimeId: RuntimeId) => [runtimeId, 'usage', 'retention'] as const,
    limits: (runtimeId: RuntimeId) => [runtimeId, 'usage', 'limits'] as const,
    modelDetail: (runtimeId: RuntimeId, r: { harnessId: string; model: string; rangeDays: number; projectPath: string | null }) =>
      [runtimeId, 'usage', 'modelDetail', r.harnessId, r.model, r.rangeDays, r.projectPath] as const,
  },
  plugins: {
    list: (runtimeId: RuntimeId) => [runtimeId, 'plugins', 'list'] as const,
    updates: (runtimeId: RuntimeId) => [runtimeId, 'plugins', 'updates'] as const,
  },
  updates: {
    app: () => [client, 'updates', 'app'] as const,
    harnesses: (runtimeId: RuntimeId) => [runtimeId, 'updates', 'harnesses'] as const,
  },
  harness: {
    all: (runtimeId: RuntimeId) => [runtimeId, 'harness'] as const,
    list: (runtimeId: RuntimeId) => [runtimeId, 'harness', 'list'] as const,
    active: (runtimeId: RuntimeId) => [runtimeId, 'harness', 'active'] as const,
    auth: (runtimeId: RuntimeId) => [runtimeId, 'harness', 'auth'] as const,
  },
  plans: {
    union: (runtimeId: RuntimeId, paths: string) => [runtimeId, 'plans', 'union', paths] as const,
    jobs: (projectPath: string, planId: string) => of(projectPath, 'plans', 'jobs', projectPath, planId),
    linked: (projectPath: string, sessionLocalId: string) => of(projectPath, 'plans', 'linked', projectPath, sessionLocalId),
  },
  worktrees: {
    diffStat: (worktreePath: string) => of(worktreePath, 'worktrees', 'diffStat', worktreePath),
  },
  workItems: {
    detail: (runtimeId: RuntimeId, sourceId: string, itemId: string) => [runtimeId, 'workItems', 'detail', sourceId, itemId] as const,
  },
  policy: {
    all: (runtimeId: RuntimeId) => [runtimeId, 'policy'] as const,
    file: (scope: 'global' | 'project', target: string) => of(target, 'policy', 'file', scope, target),
  },
  environments: {
    list: (runtimeId: RuntimeId) => [runtimeId, 'environments', 'list'] as const,
  },
  projectActions: {
    state: (projectPath: string | null) => of(projectPath, 'projectActions', 'state', projectPath),
    runs: (worktreePath: string | null) => of(worktreePath, 'projectActions', 'runs', worktreePath),
  },
  remote: {
    all: (runtimeId: RuntimeId) => [runtimeId, 'remote'] as const,
    state: (runtimeId: RuntimeId) => [runtimeId, 'remote', 'state'] as const,
    tokens: (runtimeId: RuntimeId) => [runtimeId, 'remote', 'tokens'] as const,
    devices: (runtimeId: RuntimeId) => [runtimeId, 'remote', 'devices'] as const,
    audit: (runtimeId: RuntimeId) => [runtimeId, 'remote', 'audit'] as const,
  },
  browser: {
    tabs: (sessionLocalId: string) => [client, 'browser', 'tabs', sessionLocalId] as const,
    forwards: (runtimeId: RuntimeId) => [client, 'browser', 'forwards', runtimeId] as const,
  },
  approvals: {
    pending: (runtimeId: RuntimeId) => [runtimeId, 'approvals', 'pending'] as const,
  },
  progress: {
    session: (sessionLocalId: string) => of(sessionLocalId, 'progress', 'session', sessionLocalId),
  },
  pullRequests: {
    open: (runtimeId: RuntimeId, provider?: string, repo?: string) => [runtimeId, 'openPullRequests', provider, repo] as const,
    context: (worktree: string) => of(worktree, 'pullRequestContext', worktree),
    feedback: (runtimeId: RuntimeId, provider: string, repo: string, number: number) => [runtimeId, 'pullRequestFeedback', provider, repo, number] as const,
  },
}
