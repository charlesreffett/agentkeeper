export const queryKeys = {
  workflows: { overview: (path: string) => ['workflows', path] as const },
  reviewNotes: { list: (session: string) => ['reviewNotes', session] as const },
  diffs: {
    all: () => ['diffs'] as const,
    source: (worktree: string, source: import('@shared/diffs').DiffSource) => ['diffs', worktree, 'source', source] as const,
    turns: (worktree: string) => ['diffs', worktree, 'turns'] as const,
    commits: (worktree: string) => ['diffs', worktree, 'commits'] as const,
  },
 voice:(...parts:string[])=>['voice',...parts] as const,
  pricing: {
    table: () => ['pricing', 'table'] as const,
  },
  models: {
    list: (harnessId?: string) => ['models', 'list', harnessId ?? ''] as const,
  },
  runtime: {
    info: () => ['runtime', 'info'] as const,
  },
  settings: {
    all: () => ['settings'] as const,
    app: () => ['settings', 'app'] as const,
    secrets: () => ['settings', 'secrets'] as const,
  },
  agencies: {
    list: (projectPath?: string | null) => ['agencies', 'list', projectPath ?? null] as const,
  },
  roles: {
    list: (projectPath?: string | null) => ['roles', 'list', projectPath ?? null] as const,
  },
  projects: {
    list: () => ['projects', 'list'] as const,
    folders: (path: string, filter: string) => ['projects', 'folders', path, filter] as const,
    focused: () => ['projects', 'focused'] as const,
    pinnedBranches: (projectPath: string) => ['projects', 'pinnedBranches', projectPath] as const,
  },
  files: {
    content: (rootPath: string, path: string) => ['files', 'content', rootPath, path] as const,
    search: (rootPath: string, query: string) => ['files', 'search', rootPath, query] as const,
  },
  git: {
    isRepo: (projectPath: string) => ['git', 'isRepo', projectPath] as const,
    branches: (projectPath: string) => ['git', 'branches', projectPath] as const,
  },
  sessions: {
    assignmentActivity: (parentId: string | undefined) => ['sessions', 'assignmentActivity', parentId] as const,
    search: (query: string, ids: string[]) => ['sessions', 'search', query, ids] as const,
    persisted: (projectPath: string | null) => ['sessions', 'persisted', projectPath] as const,
    historical: (projectPath: string | null) => ['sessions', 'historical', projectPath] as const,
    trackedSdkIds: (projectPath: string | null) => ['sessions', 'trackedSdkIds', projectPath] as const,
    transcript: (projectPath: string | null, sdkSessionId: string) =>
      ['sessions', 'transcript', projectPath, sdkSessionId] as const,
    subagent: (agentLocalId: string, toolUseId: string) => ['sessions', 'subagent', agentLocalId, toolUseId] as const,
  },
  stats: {
    all: () => ['stats', 'all'] as const,
  },
  usage: {
    all: () => ['usage'] as const,
    summary: (request: { rangeDays: number; groupBy: string; projectPath: string | null }) =>
      ['usage', 'summary', request.rangeDays, request.groupBy, request.projectPath] as const,
    scan: () => ['usage', 'scan'] as const,
    retention: () => ['usage', 'retention'] as const,
    limits: () => ['usage', 'limits'] as const,
    modelDetail: (r: { harnessId: string; model: string; rangeDays: number; projectPath: string | null }) =>
      ['usage', 'modelDetail', r.harnessId, r.model, r.rangeDays, r.projectPath] as const,
  },
  plugins: {
    all: ['plugins'] as const,
    list: () => ['plugins', 'list'] as const,
    updates: () => ['plugins', 'updates'] as const,
  },
  updates: {
    app: () => ['updates', 'app'] as const,
    harnesses: () => ['updates', 'harnesses'] as const,
  },
  harness: {
    list: () => ['harness', 'list'] as const,
    active: () => ['harness', 'active'] as const,
    auth: () => ['harness', 'auth'] as const,
  },
  plans: {
    jobs: (projectPath: string, planId: string) => ['plans', 'jobs', projectPath, planId] as const,
    linked: (projectPath: string, sessionLocalId: string) => ['plans', 'linked', projectPath, sessionLocalId] as const,
  },
  worktrees: {
    diffStat: (worktreePath: string) => ['worktrees', 'diffStat', worktreePath] as const,
  },
  workItems: {
    detail: (sourceId: string, itemId: string) => ['workItems', 'detail', sourceId, itemId] as const,
  },
  policy: {
    all: () => ['policy'] as const,
    file: (scope: 'global' | 'project', projectPath: string | null) => ['policy', 'file', scope, projectPath] as const,
  },
  environments: {
    list: () => ['environments', 'list'] as const,
  },
  projectActions: {
    all: () => ['projectActions'] as const,
    state: (projectPath: string | null) => ['projectActions', 'state', projectPath] as const,
    runs: (worktreePath: string | null) => ['projectActions', 'runs', worktreePath] as const,
  },
  remote: {
    all: () => ['remote'] as const,
    state: () => ['remote', 'state'] as const,
    tokens: () => ['remote', 'tokens'] as const,
    devices: () => ['remote', 'devices'] as const,
    audit: () => ['remote', 'audit'] as const,
  },
  browser: {
    tabs: (sessionLocalId: string) => ['browser', 'tabs', sessionLocalId] as const,
    forwards: () => ['browser', 'forwards'] as const,
  },
  approvals: {
    all: () => ['approvals'] as const,
    pending: () => ['approvals', 'pending'] as const,
  },
  progress: {
    all: () => ['progress'] as const,
    session: (sessionLocalId: string) => ['progress', 'session', sessionLocalId] as const,
  },
}
