import type {
  CommandDefinition,
  EventHandler,
  EventMap,
  PluginContext,
  UIContribution,
  UISlot,
  WorkItemProvider,
} from './index'
import { DEFAULT_PLUGIN_LOCALE, type PluginLocale } from './l10n.js'

export interface MockContextOptions<TSettings = unknown> {
  config?: TSettings
  secrets?: Record<string, string>
  storage?: Record<string, unknown>
  environment?: Record<string, string>
  locale?: PluginLocale
  placement?: 'client' | 'runtime'
}

export interface MockContext<TSettings = unknown> extends PluginContext<TSettings> {
  _inspect: {
    uiContributions: Map<UISlot, UIContribution[]>
    commands: Map<string, CommandDefinition>
    workItemProviders: Map<string, WorkItemProvider>
    eventHandlers: Map<keyof EventMap, Set<EventHandler<keyof EventMap>>>
    logs: Array<{ level: string; msg: string; meta?: unknown }>
    emit<K extends keyof EventMap>(event: K, payload: EventMap[K]): void
    setLocale(locale: PluginLocale): void
  }
}

export function createMockContext<TSettings = unknown>(
  options: MockContextOptions<TSettings> = {},
): MockContext<TSettings> {
  const storage = new Map<string, unknown>(
    Object.entries(options.storage ?? {}),
  )
  const secrets = new Map<string, string>(
    Object.entries(options.secrets ?? {}),
  )
  const uiContributions = new Map<UISlot, UIContribution[]>()
  const commands = new Map<string, CommandDefinition>()
  const workItemProviders = new Map<string, WorkItemProvider>()
  const eventHandlers = new Map<
    keyof EventMap,
    Set<EventHandler<keyof EventMap>>
  >()
  const logs: Array<{ level: string; msg: string; meta?: unknown }> = []
  let locale = options.locale ?? DEFAULT_PLUGIN_LOCALE
  const localeListeners = new Set<(locale: PluginLocale) => void>()

  return {
    config: (options.config ?? undefined) as TSettings,
    logger: {
      debug: (msg, meta) => logs.push({ level: 'debug', msg, meta }),
      info: (msg, meta) => logs.push({ level: 'info', msg, meta }),
      warn: (msg, meta) => logs.push({ level: 'warn', msg, meta }),
      error: (msg, meta) => logs.push({ level: 'error', msg, meta }),
    },
    storage: {
      async get<T>(key: string) {
        return storage.get(key) as T | undefined
      },
      async set(key, value) {
        storage.set(key, value)
      },
      async delete(key) {
        storage.delete(key)
      },
      async list(prefix?: string) {
        return Array.from(storage.keys()).filter(
          (k) => !prefix || k.startsWith(prefix),
        )
      },
    },
    secrets: {
      async get(key) {
        return secrets.get(key)
      },
      async set(key, value) {
        secrets.set(key, value)
      },
      async delete(key) {
        secrets.delete(key)
      },
    },
    environment: {
      async get(name) {
        return options.environment?.[name]
      },
    },
    events: {
      on(event, handler) {
        const set = eventHandlers.get(event) ?? new Set()
        set.add(handler as EventHandler<keyof EventMap>)
        eventHandlers.set(event, set)
        return () => {
          set.delete(handler as EventHandler<keyof EventMap>)
        }
      },
      emit<K extends keyof EventMap>(event: K, payload: EventMap[K]) {
        const handlers = eventHandlers.get(event)
        if (!handlers) return
        for (const h of handlers) {
          void (h as EventHandler<K>)(payload)
        }
      },
    },
    workItems: {
      register(source: WorkItemProvider) {
        workItemProviders.set(source.id, source)
      },
      unregister(id: string) {
        workItemProviders.delete(id)
      },
    },
    ui: {
      contribute(slot, contribution) {
        const arr = uiContributions.get(slot) ?? []
        arr.push(contribution)
        uiContributions.set(slot, arr)
        return () => {
          const next = (uiContributions.get(slot) ?? []).filter(
            (c) => c.id !== contribution.id,
          )
          uiContributions.set(slot, next)
        }
      },
    },
    commands: {
      register(cmd) {
        commands.set(cmd.id, cmd)
        return () => {
          commands.delete(cmd.id)
        }
      },
    },
    background: {
      every: () => () => {},
      once: () => () => {},
    },
    projects: {
      async list() { return [] },
    },
    process: {
      async execFile() {
        throw new Error('Native process broker is not configured for this mock context')
      },
    },
    fetch: globalThis.fetch.bind(globalThis),
    placement: options.placement ?? 'client',
    get locale() {
      return locale
    },
    onLocaleChanged(listener) {
      localeListeners.add(listener)
      return () => localeListeners.delete(listener)
    },
    _inspect: {
      uiContributions,
      commands,
      workItemProviders,
      eventHandlers,
      logs,
      emit<K extends keyof EventMap>(event: K, payload: EventMap[K]) {
        const handlers = eventHandlers.get(event)
        if (!handlers) return
        for (const h of handlers) {
          void (h as EventHandler<K>)(payload)
        }
      },
      setLocale(next: PluginLocale) {
        locale = next
        for (const listener of localeListeners) listener(next)
      },
    },
  }
}
