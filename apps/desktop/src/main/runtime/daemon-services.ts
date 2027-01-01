import type { RuntimeServer } from '@agentkeeper/runtime'
import { restoreUsageHolds, setWorkItemRegistry } from '../agent'
import { approvalBroker } from '../approvals'
import { warmCapabilities } from '../capabilities'
import { flush as flushCostLedger, init as initCostLedger } from '../cost-ledger'
import { runLegacyImport } from '../db/legacy-import'
import { pruneOrphanedDrafts } from '../drafts'
import * as environmentModule from '../environments'
import { noteUse } from '../environments/last-use'
import { runtimeActivity } from '../environments/runtime-activity'
import { harnessRegistry, initHarnessDefault } from '../harness'
import { initializeHarnessUpdates } from '../harness-updates'
import { warmAvailableModels } from '../models'
import * as pluginStore from '../plugin-store'
import { initPricing } from '../pricing'
import { markInterruptedRuns, stopAllRuns } from '../project-actions'
import { startPeers, stopPeers } from '../peers'
import { restoreRemoteAssignments, startRemotePolling, stopRemotePolling } from '../remote-assignments'
import { startRemoteAccess, stopRemoteAccess } from '../remote'
import { setDesktopLookup } from '../remote/desktop-port'
import { interruptRunningAssignments } from '../session-assignments'
import { pruneExpiredIfEnabled } from '../session-registry'
import { settingsStore } from '../settings'
import { recentProjectsStore } from '../store'
import { resumeInterruptedCleanups } from '../task-cleanup'
import { setDesktopPresence } from '../stats'
import { startUsageScanner, stopUsageScanner } from '../usage/scanner'
import { workflowDispatcher, workflowEngine } from '../workflows/runtime'
import { reconcileAllWorktrees } from '../worktrees'
import { CLIENT_CAPABILITIES, CLIENT_METHODS, INTERNAL_METHOD_PREFIX, internalMethod, type RuntimeModuleName } from '../../shared/runtime-protocol'
import type { BrowserToolRequest } from '../../shared/browser-tools'
import { browserAgentTools, setBrowserPort } from './browser-port'
import { buildBrowserAgentTools } from './browser-agent-tools'
import * as clientFacade from './client-facade'
import { requestSignal } from './request-context'
import { createPluginSecrets, secretsBackendKind } from '../secrets'
import { setRuntimeDataFolder } from '../access-ceiling'
import { startRuntimeServices } from './handlers'
import * as plugins from './plugin-service'
import { runtimeWorkItemRegistry } from './work-items-proxy'

export { countUse, noteUse, noteUseOfEvent } from '../environments/last-use'
export { createRuntimeHandlers } from './handlers'
export { sqliteEventStore } from './event-store'
export { buildRuntimeSnapshot } from './snapshot'
export { KeepAwake } from './keep-awake'
export { isWorking, runtimeWork } from './work'
export { INTERNAL_TOPICS, resumeSeq, subscribe, TRANSIENT_TOPICS } from './events'
export { configureRemoteHost } from '../remote/host'
export { setDeviceRuntimeHandlers } from '../remote/device-methods'
export { setOwnerServer } from '../remote/device-server'
export { notifyDesktopChanged } from '../remote/desktop-port'

type ModuleTable = Record<RuntimeModuleName, Record<string, unknown>>

export function exposedModules(): ModuleTable {
  return {
    pluginStore,
    plugins,
    clientFacade,
    environmentService: { create: environmentModule.create, connectionTarget: environmentModule.connectionTarget, activity: runtimeActivity, used: noteUse },
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function internalFunction(modules: ModuleTable, method: string): ((...args: any[]) => unknown) | null {
  if (!method.startsWith(INTERNAL_METHOD_PREFIX)) return null
  const [name, fn] = method.slice(INTERNAL_METHOD_PREFIX.length).split('.')
  if (!name || !fn || !Object.hasOwn(modules, name)) return null
  const module = modules[name as RuntimeModuleName]
  const target = Object.hasOwn(module, fn) ? module[fn] : undefined
  // Classes such as RemoteError are exported too; only plain functions are callable.
  return typeof target === 'function' && !/^class\b/.test(Function.prototype.toString.call(target))
    ? target as (...args: unknown[]) => unknown
    : null
}

/** Every `internal:` method internalFunction() resolves. */
export function internalMethods(modules: ModuleTable): string[] {
  return Object.entries(modules).flatMap(([name, module]) => Object.keys(module)
    .map((fn) => internalMethod(name as RuntimeModuleName, fn))
    .filter((method) => internalFunction(modules, method)))
}

const BROWSER_TOOL_TIMEOUT_MS = 120_000

const labStats = { started: 0, completed: 0, aborted: 0 }

/** Methods the runtime lab's smoke test uses to observe cancellation; off unless AGENTKEEPER_LAB_METHODS=1. */
export function labHandlers(): Map<string, (...args: never[]) => unknown> {
  return new Map<string, (...args: never[]) => unknown>([
    ['lab.sleep', (ms: number) => {
      const signal = requestSignal()
      labStats.started++
      return new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => { labStats.completed++; resolve('completed') }, Math.min(Math.max(Number(ms) || 0, 0), 600_000))
        signal?.addEventListener('abort', () => {
          clearTimeout(timer)
          labStats.aborted++
          reject(new Error('aborted'))
        }, { once: true })
      })
    }],
    ['lab.stats', () => ({ ...labStats })],
    // Runs a real agent tool for a session, since the stub harness takes no MCP servers.
    ['lab.browserTool', async (sessionLocalId: string, name: string, args: Record<string, unknown>) => {
      const found = browserAgentTools(sessionLocalId).find((entry) => entry.name === name)
      if (!found) throw new Error(`No tool ${name}`) // i18n-ignore: test tooling
      return found.handler(args, {})
    }],
    ['lab.secrets', async (value?: string) => {
      const store = createPluginSecrets('lab-smoke')
      if (typeof value === 'string') await store.set('probe', value)
      return { backend: await secretsBackendKind(), readBack: await store.get('probe') ?? null }
    }],
  ])
}

/** Capabilities only a client has, reached back over its connection. */
export function installClientPorts(server: RuntimeServer): void {
  setBrowserPort({
    closeSessionTabs(sessionLocalId, owner) {
      server.clientWith(CLIENT_CAPABILITIES.browser)?.notify(CLIENT_METHODS.closeSessionTabs, [sessionLocalId, owner])
    },
    agentTools(callerId) {
      if (!server.clientWith(CLIENT_CAPABILITIES.browserAgentTools)) return []
      return buildBrowserAgentTools(callerId, (request: BrowserToolRequest, signal?: AbortSignal) => {
        const client = server.clientWith(CLIENT_CAPABILITIES.browser)
        if (!client) throw new Error('The in-app browser is not available: no AgentKeeper window is connected.') // i18n-ignore: model-facing
        return client.request(CLIENT_METHODS.browserTool, [request], { timeoutMs: BROWSER_TOOL_TIMEOUT_MS, ...(signal ? { signal } : {}) })
      })
    },
  })
  setWorkItemRegistry(runtimeWorkItemRegistry(plugins.runtimeWorkItems, {
    available: () => server.clientWith(CLIENT_CAPABILITIES.workItems) !== null,
    call(op, args) {
      const client = server.clientWith(CLIENT_CAPABILITIES.workItems)
      if (!client) return Promise.reject(new Error('Provider not available: its plugin runs in the AgentKeeper desktop app, which is not connected.')) // i18n-ignore: agent-facing
      return client.request(CLIENT_METHODS.workItems, [op, ...args])
    },
  }))
  setDesktopLookup((capability) => server.clientWith(capability))
  setDesktopPresence(() => server.connections().some(({ client }) => client?.name === 'desktop'))
}

/** What the desktop's main process used to do at launch for runtime state. */
export async function startRuntime(userData: string): Promise<void> {
  setRuntimeDataFolder(userData)
  interruptRunningAssignments(restoreRemoteAssignments())
  // Legacy sessions are imported without their ambiguous provider references.
  runLegacyImport(userData)
  pruneOrphanedDrafts()
  // Agents from the last run are gone, so nothing can answer their prompts.
  approvalBroker.expireStale()
  markInterruptedRuns()
  void reconcileAllWorktrees(recentProjectsStore.list().map((p) => p.path))
    .then(() => resumeInterruptedCleanups())
    .catch((error) => console.error('[task-cleanup] startup recovery failed:', error))
  initPricing()
  initCostLedger(userData)
  pluginStore.pruneLegacyBundledPlugins()
  initHarnessDefault(settingsStore.get().harnessId)
  warmAvailableModels()
  warmCapabilities()
  startUsageScanner()
  startRuntimeServices()
  // Before the plugins, whose first events may already be wanted.
  workflowDispatcher.start()
  plugins.startPlugins()
  restoreUsageHolds()
  void workflowEngine.recover().catch((error) => console.error('[workflows] Startup recovery failed:', error))
  initializeHarnessUpdates()
  environmentModule.startEnvironments()
  try { await startPeers() } catch { console.error('[peers] startup failed') }
  startRemotePolling()
  await startRemoteAccess().catch((error: unknown) => console.error('[remote] startup failed:', error))
}

export async function stopRuntime(): Promise<void> {
  workflowDispatcher.stop()
  workflowEngine.stop()
  stopRemotePolling()
  try { await stopPeers() } catch { console.error('[peers] shutdown failed') }
  await stopRemoteAccess()
  pruneExpiredIfEnabled()
  flushCostLedger()
  stopUsageScanner()
  await plugins.stopPlugins()
  stopAllRuns()
  await environmentModule.stopEnvironments()
  await Promise.allSettled(harnessRegistry.list().map((adapter) => adapter.dispose?.()))
}
