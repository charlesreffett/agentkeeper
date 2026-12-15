import type { IssueTransition, WorkItem, WorkItemCreateParams, WorkItemProvider, WorkItemStatus } from '@agentkeeper/sdk'
import {
  addComment as cliAddComment,
  createIssue,
  getFieldMeta,
  getIssue,
  getIssueTransitions,
  listIssues,
  mapToWorkItem,
  transitionIssue,
  updateIssueStatus,
} from './jira-cli.js'
import { t } from './l10n.js'

export class JiraWorkItemProvider implements WorkItemProvider {
  readonly id = 'jira'
  readonly label = 'Jira' // i18n-ignore: product name

  private cache: WorkItem[] = []
  private lastError: Error | null = null

  constructor(
    private projectKeys: string[] = [],
    private legacyProjectKey?: string,
    private onStatusChanged?: (id: string, status: WorkItemStatus) => void,
  ) {}

  async list(): Promise<WorkItem[]> {
    if (this.cache.length === 0) {
      await this.refresh()
    }
    // Empty cache after a failed fetch must surface the error, not masquerade as "no issues"
    if (this.cache.length === 0 && this.lastError) throw this.lastError
    return this.cache
  }

  async get(id: string): Promise<WorkItem | undefined> {
    const [raw, fieldMeta] = await Promise.all([getIssue(id), getFieldMeta().catch(() => new Map<string, string>())])
    return raw ? mapToWorkItem(raw, fieldMeta) : undefined
  }

  async updateStatus(id: string, status: WorkItemStatus): Promise<void> {
    await updateIssueStatus(id, status)
    this.onStatusChanged?.(id, status)
  }

  async addComment(id: string, body: string): Promise<void> {
    await cliAddComment(id, body)
  }

  async getTransitions(id: string): Promise<IssueTransition[]> {
    return getIssueTransitions(id)
  }

  async transition(id: string, name: string): Promise<void> {
    await transitionIssue(id, name)
    const item = await this.get(id)
    if (item) this.onStatusChanged?.(id, item.status)
  }

  async create(params: WorkItemCreateParams): Promise<WorkItem> {
    const key = this.legacyProjectKey ?? this.projectKeys[0]
    if (!key) throw new Error(t('error.noProjectKey'))
    return this.createForProject(key, params)
  }

  async createForProject(key: string, params: WorkItemCreateParams): Promise<WorkItem> {
    const raw = await createIssue(key, params)
    const item = mapToWorkItem(raw)
    this.cache.push(item)
    return item
  }

  async refresh(): Promise<void> {
    const keys = this.projectKeys
    const fieldMeta = await getFieldMeta().catch(() => new Map<string, string>())
    try {
      if (keys.length > 0) {
        // Per-board so one inaccessible project can't wipe out every other board's issues
        const results = await Promise.allSettled(keys.map((k) => listIssues(k)))
        const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
        if (failures.length === results.length) throw failures[0]!.reason
        const raw = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
        this.cache = raw.map((r) => mapToWorkItem(r, fieldMeta))
      } else if (this.legacyProjectKey) {
        this.cache = (await listIssues(this.legacyProjectKey)).map((r) => mapToWorkItem(r, fieldMeta))
      } else {
        this.cache = (await listIssues()).map((r) => mapToWorkItem(r, fieldMeta))
      }
      this.lastError = null
    } catch (err) {
      // Log but don't rethrow — background pollers must not crash; list() reads lastError
      this.lastError = err instanceof Error ? err : new Error(String(err))
      console.error('[jira] refresh failed:', this.lastError)
    }
  }
}
