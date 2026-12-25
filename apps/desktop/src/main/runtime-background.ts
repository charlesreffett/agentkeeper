import type { RuntimeWork } from '@agentkeeper/runtime'
import { app, dialog, type MessageBoxOptions } from 'electron'
import { clientSettings } from './client-settings'
import { t } from './i18n'
import type { ConflictChoice, RuntimeConflict } from './runtime-process'

let stopWithApp = false

/** Whether quitting now leaves this computer's runtime running. */
export function keepRuntimeRunning(): boolean {
  return !stopWithApp && clientSettings.get().keepRuntimeRunning
}

export function quitAndStopRuntime(): void {
  stopWithApp = true
  app.quit()
}

function workText(work: RuntimeWork | null): string {
  return work
    ? t('native.dialog.runtimeWork.known', { sessions: work.sessions, tasks: work.tasks })
    : t('native.dialog.runtimeWork.unknown')
}

async function choose<T>(options: Pick<MessageBoxOptions, 'message' | 'detail'>, buttons: Array<[label: string, value: T]>, fallback: T): Promise<T> {
  const index = buttons.findIndex(([, value]) => value === fallback)
  const { response } = await dialog.showMessageBox({
    type: 'warning', ...options, buttons: buttons.map(([label]) => label), defaultId: index, cancelId: index, noLink: true,
  })
  return buttons[response]?.[1] ?? fallback
}

/** Shown before there is a window: a runtime left by an earlier run cannot simply be used. */
export function askAboutRunningRuntime({ kind, pid, version, work }: RuntimeConflict): Promise<ConflictChoice> {
  const quit: [string, ConflictChoice] = [t('native.dialog.runtimeConflict.quit'), 'quit']
  const replace: [string, ConflictChoice] = [t('native.dialog.runtimeConflict.replace'), 'replace']
  const values = { version, app: app.getVersion(), pid }
  switch (kind) {
    case 'incompatible':
      return choose({
        message: t('native.dialog.runtimeConflict.incompatible', values),
        detail: `${workText(work)}\n\n${t('native.dialog.runtimeConflict.incompatibleDetail')}`,
      }, [quit, replace], 'quit')
    case 'outdated':
      return choose({
        message: t('native.dialog.runtimeConflict.outdated', values),
        detail: `${workText(work)}\n\n${t('native.dialog.runtimeConflict.outdatedDetail')}`,
      }, [[t('native.dialog.runtimeConflict.use'), 'use'], replace], 'use')
    case 'unresponsive':
      return choose({
        message: t('native.dialog.runtimeConflict.unresponsive', values),
        detail: t('native.dialog.runtimeConflict.unresponsiveDetail'),
      }, [[t('native.dialog.runtimeConflict.wait'), 'use'], replace, quit], 'use')
  }
}

/** An update replaces the files a running runtime still loads, so the runtime stops with the app. */
export async function installUpdate(readWork: () => Promise<RuntimeWork | null>, install: () => void): Promise<void> {
  if (!keepRuntimeRunning()) return install()
  const work = await readWork()
  if (!work || work.sessions || work.tasks) {
    const confirmed = await choose({ message: t('native.dialog.updateStopsAgents.message'), detail: workText(work) }, [
      [t('native.dialog.updateStopsAgents.cancel'), false],
      [t('native.dialog.updateStopsAgents.install'), true],
    ], false)
    if (!confirmed) return
  }
  stopWithApp = true
  try {
    install()
  } catch (error) {
    stopWithApp = false
    throw error
  }
}
