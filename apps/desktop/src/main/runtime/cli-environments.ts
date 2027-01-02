import path from 'node:path'
import { IPC_CHANNELS } from '../../shared/ipc-contract'
import { internalMethod } from '../../shared/runtime-protocol'
import type { EnvironmentConnectionTarget, EnvironmentDestroyPreview, EnvironmentDestroyResult, EnvironmentInfo } from '../../shared/environments'

export interface EnvironmentCliContext {
  call(method: string, ...params: unknown[]): Promise<unknown>
  print(line: string): void
  options: { json: boolean; yes: boolean; project?: string | undefined; name?: string | undefined }
  pollMs?: number
}

export function formatEnvironment(environment: EnvironmentInfo): string {
  const { destination } = environment
  return [
    environment.id,
    environment.name.padEnd(20),
    (environment.operation ? `${environment.state} (${environment.operation})` : environment.state).padEnd(18),
    destination ? `${destination.user}@${destination.host}:${destination.port}` : '-',
    ...(environment.orphan ? ['orphan'] : []),
    ...(environment.error ? [`error: ${environment.error}`] : []),
  ].join('  ')
}

function describePreview(preview: EnvironmentDestroyPreview): string[] {
  const lines: string[] = []
  if (preview.notInspected) lines.push(`Not checked for unsaved work (${preview.notInspected}).`) // i18n-ignore: operator CLI output
  for (const repository of preview.repositories) {
    lines.push(repository.unreadable
      ? `${repository.path}: could not be read` // i18n-ignore: operator CLI output
      : `${repository.path}: ${repository.uncommitted} uncommitted, ${repository.unpushed} unpushed, ${repository.stashes} stashed`) // i18n-ignore: operator CLI output
  }
  if (preview.incomplete) lines.push('The search was incomplete; there may be more.') // i18n-ignore: operator CLI output
  if (preview.activeSessions) lines.push(`${preview.activeSessions} active sessions.`) // i18n-ignore: operator CLI output
  return lines.length ? lines : ['No uncommitted or unpushed work found.'] // i18n-ignore: operator CLI output
}

/** `agentkeeperd env …`; returns the exit code. */
export async function runEnvironmentCommand(context: EnvironmentCliContext, command: string | undefined, target: string | undefined): Promise<number> {
  const { call, print, options } = context
  const show = (value: EnvironmentInfo | EnvironmentInfo[]) => {
    if (options.json) print(JSON.stringify(value))
    else for (const entry of [value].flat()) print(formatEnvironment(entry))
  }
  const list = async () => await call(IPC_CHANNELS.environmentsList) as EnvironmentInfo[]
  const needed = (value: string | undefined, what: string): string => {
    if (!value) throw new Error(`env ${command} needs ${what}`) // i18n-ignore: operator CLI output
    return value
  }
  switch (command) {
    case 'list': {
      const environments = await list()
      if (!environments.length && !options.json) print('No environments.') // i18n-ignore: operator CLI output
      else show(environments)
      return 0
    }
    case 'create': {
      const recipeId = needed(target, 'a recipe id') // i18n-ignore: operator CLI output
      const projectPath = path.resolve(needed(options.project, '--project DIR'))
      let environment = await call(internalMethod('environmentService', 'create'), { projectPath, recipeId, ...(options.name ? { name: options.name } : {}) }) as EnvironmentInfo
      while (environment.operation) {
        await new Promise((resolve) => setTimeout(resolve, context.pollMs ?? 500))
        environment = (await list()).find((entry) => entry.id === environment.id)!
      }
      show(environment)
      return environment.state === 'ready' ? 0 : 1
    }
    case 'check':
    case 'suspend':
    case 'resume': {
      const channel = { check: IPC_CHANNELS.environmentsCheck, suspend: IPC_CHANNELS.environmentsSuspend, resume: IPC_CHANNELS.environmentsResume }[command]
      show(await call(channel, needed(target, 'an environment id')) as EnvironmentInfo) // i18n-ignore: operator CLI output
      return 0
    }
    case 'connect': {
      // The desktop owns its connections; this prints what to connect to.
      const connection = await call(internalMethod('environmentService', 'connectionTarget'), needed(target, 'an environment id')) as EnvironmentConnectionTarget // i18n-ignore: operator CLI output
      if (options.json) { print(JSON.stringify(connection)); return 0 }
      const { ssh } = connection
      print(`ssh destination: ${ssh.user}@${ssh.host} port ${ssh.port}`) // i18n-ignore: operator CLI output
      print(`host key:        ${ssh.hostKey}`) // i18n-ignore: operator CLI output
      print(`command:         ${connection.remoteCommand}`)
      if (ssh.profile) print(`profile:         ${ssh.profile}`)
      print('Open it from Settings → Connections → Environments → Connect in the desktop app.') // i18n-ignore: operator CLI output
      return 0
    }
    case 'destroy': {
      const id = needed(target, 'an environment id') // i18n-ignore: operator CLI output
      const preview = await call(IPC_CHANNELS.environmentsPreviewDestroy, id) as EnvironmentDestroyPreview
      for (const line of describePreview(preview)) print(line)
      if (!options.yes) {
        print(`Nothing was destroyed. Run again with --yes to destroy ${id}.`) // i18n-ignore: operator CLI output
        return 2
      }
      const result = await call(IPC_CHANNELS.environmentsDestroy, id, preview.confirmation) as EnvironmentDestroyResult
      if (result.status === 'changed') {
        for (const line of describePreview(result.preview)) print(line)
        print('Its contents changed meanwhile. Nothing was destroyed.') // i18n-ignore: operator CLI output
        return 2
      }
      show(result.environment)
      return result.environment.state === 'destroyed' ? 0 : 1
    }
    case 'forget':
      await call(IPC_CHANNELS.environmentsForget, needed(target, 'an environment id')) // i18n-ignore: operator CLI output
      return 0
    case 'orphans': {
      const found = await call(IPC_CHANNELS.environmentsFindOrphans, path.resolve(needed(options.project, '--project DIR')), needed(target, 'a recipe id')) as EnvironmentInfo[] // i18n-ignore: operator CLI output
      if (!found.length && !options.json) print('No orphans found.') // i18n-ignore: operator CLI output
      else show(found)
      return 0
    }
    default:
      throw new Error(`unknown env command "${command ?? ''}"`) // i18n-ignore: operator CLI output
  }
}
