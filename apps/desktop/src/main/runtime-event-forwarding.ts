import { BrowserWindow, Notification } from 'electron'
import { appWebContents } from './app-web-contents'
import type { RuntimeEvent } from './runtime/events'
import { clientSettings } from './client-settings'
import { noteRuntimeRevision } from './desktop-settings'
import { IPC_CHANNELS, type CleanupOffer } from '../shared/ipc-contract'

export function ipcMessageFor(event: RuntimeEvent): [string, ...unknown[]] | null {
  switch (event.topic) {
    case 'session.created': return [IPC_CHANNELS.sessionCreated, event.payload.sessionLocalId]
    case 'session.deleted': return [IPC_CHANNELS.sessionDeleted, event.payload.sessionLocalId]
    case 'session.event': return [IPC_CHANNELS.sessionEvent, event.payload]
    case 'session.status': return [IPC_CHANNELS.sessionStatus, event.payload]
    case 'session.stats': return [IPC_CHANNELS.sessionStats, event.payload]
    case 'session.queue': return [IPC_CHANNELS.sessionQueue, event.payload]
    case 'agency.scaling': return [IPC_CHANNELS.agencyScaling, event.payload]
    case 'approvals.changed': return [IPC_CHANNELS.approvalsChanged, event.payload]
    case 'terminal.data': return [IPC_CHANNELS.terminalData, event.payload.id, event.payload.data]
    case 'models.changed': return [IPC_CHANNELS.modelsChanged, event.payload]
    case 'projectActions.run': return [IPC_CHANNELS.projectActionsRunChanged, event.payload]
    case 'projectActions.notice': return [IPC_CHANNELS.projectActionsNotice, event.payload]
    case 'projectActions.output': return [IPC_CHANNELS.projectActionsOutput, event.payload]
    case 'environments.changed': return [IPC_CHANNELS.environmentsChanged, event.payload]
    case 'cleanup.offer': return [IPC_CHANNELS.taskCleanupOffer, event.payload]
    case 'cleanup.attention': return null
    case 'cleanup.progress': return [IPC_CHANNELS.taskCleanupProgress, event.payload]
    case 'harnessUpdates.state': return [IPC_CHANNELS.harnessUpdatesStateChanged, event.payload]
    case 'usage.limits': return [IPC_CHANNELS.usageLimitsChanged, event.payload]
    case 'usage.scan': return [IPC_CHANNELS.usageScanProgress, event.payload]
    case 'plans.updated': return [IPC_CHANNELS.planUpdated, event.payload]
    case 'plans.progress': return [IPC_CHANNELS.progressUpdated, event.payload]
    case 'commands.changed': return [IPC_CHANNELS.commandsChanged]
    case 'mobile.push':
    case 'mobile.sessionsChanged':
      return null
    case 'plugin.ui': return ['plugin:ui-contribution', event.payload]
    case 'plugin.event': return [IPC_CHANNELS.pluginEvent, event.payload.event, event.payload.payload]
    case 'settings.changed': return [IPC_CHANNELS.settingsChanged]
  }
}

function sendToApp(channel: string, ...args: unknown[]): void {
  for (const wc of appWebContents()) {
    if (!wc.isDestroyed()) wc.send(channel, ...args)
  }
}

function notifyCleanupOffer(offer: CleanupOffer): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({ title: 'AgentKeeper', body: offer.title }) // i18n-ignore: product name; body is localized by the runtime
  notification.on('click', () => {
    BrowserWindow.getAllWindows()[0]?.show()
    sendToApp(IPC_CHANNELS.taskCleanupOffer, offer)
  })
  notification.show()
}

export function forwardRuntimeEvent(event: RuntimeEvent): void {
  if (event.topic === 'cleanup.attention') {
    if (['all', 'notification-only'].includes(clientSettings.get().notifications)) notifyCleanupOffer(event.payload)
    return
  }
  if (event.topic === 'settings.changed') noteRuntimeRevision(event.payload.revision)
  const message = ipcMessageFor(event)
  if (message) sendToApp(...message)
}
