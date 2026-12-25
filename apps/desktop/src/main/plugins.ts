import { EventEmitter } from 'node:events'
import type {
  EventBus,
  EventHandler,
  EventMap,
  IssueTransition,
  WorkItem,
  WorkItemCreateParams,
  WorkItemReference,
  WorkItemRegistry,
  WorkItemProvider,
  WorkItemStatus,
} from '@agentkeeper/sdk'

export interface WorkItemRegistryFull extends WorkItemRegistry {
  list(sourceId?: string): Promise<WorkItem[]>
  get(reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>): Promise<WorkItem | undefined>
  updateStatus(reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>, status: WorkItemStatus): Promise<void>
  getTransitions(reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>): Promise<IssueTransition[]>
  transition(reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>, name: string): Promise<void>
  addComment(reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>, body: string): Promise<void>
  create(sourceId: string, params: WorkItemCreateParams): Promise<WorkItem>
}

export class WorkItemRegistryImpl implements WorkItemRegistryFull {
  private readonly sources = new Map<string, WorkItemProvider>()

  register(source: WorkItemProvider): void {
    if (this.sources.has(source.id)) {
      throw new Error(`Work-item source '${source.id}' is already registered`)
    }
    this.sources.set(source.id, source)
  }

  unregister(id: string): void {
    this.sources.delete(id)
  }

  has(sourceId: string): boolean {
    return this.sources.has(sourceId)
  }

  async list(sourceId?: string): Promise<WorkItem[]> {
    const selected = sourceId ? [this.requireSource(sourceId)] : Array.from(this.sources.values())
    const results = await Promise.all(selected.map((source) => source.list()))
    return results.flat()
  }

  async get(reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>): Promise<WorkItem | undefined> {
    return this.requireSource(reference.sourceId).get(reference.itemId)
  }

  async updateStatus(reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>, status: WorkItemStatus): Promise<void> {
    const source = this.requireSource(reference.sourceId)
    if (!source.updateStatus) throw new Error(`Source '${source.id}' does not support updateStatus`)
    await source.updateStatus(reference.itemId, status)
  }

  async getTransitions(reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>): Promise<IssueTransition[]> {
    const source = this.requireSource(reference.sourceId)
    if (!source.getTransitions) throw new Error(`Source '${source.id}' does not support getTransitions`)
    return source.getTransitions(reference.itemId)
  }

  async transition(reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>, name: string): Promise<void> {
    const source = this.requireSource(reference.sourceId)
    if (!source.transition) throw new Error(`Source '${source.id}' does not support transition`)
    await source.transition(reference.itemId, name)
  }

  async addComment(reference: Pick<WorkItemReference, 'sourceId' | 'itemId'>, body: string): Promise<void> {
    const source = this.requireSource(reference.sourceId)
    if (!source.addComment) throw new Error(`Source '${source.id}' does not support addComment`)
    await source.addComment(reference.itemId, body)
  }

  async create(sourceId: string, params: WorkItemCreateParams): Promise<WorkItem> {
    const source = this.requireSource(sourceId)
    if (!source.create) throw new Error(`Source '${source.id}' does not support create`)
    return source.create(params)
  }

  private requireSource(sourceId: string): WorkItemProvider {
    const source = this.sources.get(sourceId)
    if (!source) throw new Error('Provider not available')
    return source
  }
}

export function createPluginEventBus(): EventBus {
  const emitter = new EventEmitter()
  return {
    on<K extends keyof EventMap>(event: K, handler: EventHandler<K>): () => void {
      emitter.on(event as string, handler as (...args: unknown[]) => void)
      return () => emitter.off(event as string, handler as (...args: unknown[]) => void)
    },
    emit<K extends keyof EventMap>(event: K, payload: EventMap[K]): void {
      emitter.emit(event as string, payload)
    },
  }
}
