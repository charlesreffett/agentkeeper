import { EventEmitter } from 'node:events'
import { initPluginLoader } from './plugin-loader.js'
import { pluginStore } from './plugin-store-client'
import { runtimeModule } from './runtime-link'
import { connectedRuntimes } from './runtime-router'
import type * as ClientFacade from './runtime/client-facade'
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

function buildEventBus(): EventBus {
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

// Module-scoped references for IPC access
let pluginEventBus: EventBus | null = null

export function getPluginEventBus(): EventBus | null {
  return pluginEventBus
}

export async function getPluginConfig(pluginId: string): Promise<Record<string, unknown>> {
  const rows = await pluginStore.storageEntries(pluginId)
  return Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value) as unknown]))
}

export async function setPluginConfig(pluginId: string, config: unknown): Promise<void> {
  if (config !== null && typeof config === 'object') {
    await pluginStore.storageSetMany(pluginId, Object.entries(config as Record<string, unknown>).map(([key, value]) => [key, JSON.stringify(value)]))
  }
  pluginEventBus?.emit('settings.changed', { pluginId, config })
}

/** Every runtime matches the event against its own repositories and sessions. */
function tellRuntimes(event: 'pullRequest.merged' | 'workItem.statusChanged', payload: unknown): void {
  for (const runtimeId of connectedRuntimes()) {
    void runtimeModule<typeof ClientFacade>('clientFacade', runtimeId).pluginEvent(event, payload).catch(console.error)
  }
}

export async function activatePlugins(
  workItemRegistry: WorkItemRegistryFull,
  webContents?: Electron.WebContents,
): Promise<void> {
  // Initialize event bus before loader so getPluginEventBus() is non-null during activation
  if (!pluginEventBus) {
    pluginEventBus = buildEventBus()
    // Task cleanup runs in the runtime, which owns worktrees and sessions.
    pluginEventBus.on('pullRequest.merged', (event) => tellRuntimes('pullRequest.merged', event))
    pluginEventBus.on('workItem.statusChanged', (event) => tellRuntimes('workItem.statusChanged', event))
  }
  await initPluginLoader(workItemRegistry, webContents)
}
