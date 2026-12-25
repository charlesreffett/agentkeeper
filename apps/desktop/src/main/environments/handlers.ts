import { IPC_CHANNELS } from '../../shared/ipc-contract'
import type { EnvironmentManager } from './manager'

type Handler = (...args: never[]) => unknown

/**
 * Also reachable by paired devices with the admin scope, so anything a call
 * must not skip, such as the destroy confirmation, belongs in the manager.
 */
export function environmentHandlers(environments: () => EnvironmentManager): Map<string, Handler> {
  return new Map<string, Handler>([
    [IPC_CHANNELS.environmentsList, () => environments().list()],
    [IPC_CHANNELS.environmentsCheck, (id: string) => environments().check(id)],
    [IPC_CHANNELS.environmentsCancel, (id: string) => environments().cancel(id)],
    [IPC_CHANNELS.environmentsSuspend, (id: string) => environments().suspend(id)],
    [IPC_CHANNELS.environmentsResume, (id: string) => environments().resume(id)],
    [IPC_CHANNELS.environmentsPreviewDestroy, (id: string) => environments().previewDestroy(id)],
    [IPC_CHANNELS.environmentsDestroy, (id: string, confirmation: string) => environments().destroy(id, confirmation)],
    [IPC_CHANNELS.environmentsForget, (id: string) => environments().forget(id)],
    [IPC_CHANNELS.environmentsFindOrphans, (projectPath: string, recipeId: string) => environments().findOrphans(projectPath, recipeId)],
  ])
}
