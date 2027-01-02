import fs from 'node:fs'
import path from 'node:path'
import { IPC_CHANNELS, PROJECT_LIMIT, type ProjectFolderCheck, type RecentProject } from '../../shared/ipc-contract'
import { cloneFolderName, isCloneUrl } from '../../shared/repository-identity'
import { maskCredentials } from '../../shared/redact-text'
import type { CliArgs } from './cli-devices'
import { CLI } from './cli-name'

// i18n-ignore: operator CLI output
export const PROJECT_USAGE = `  project [list] [--json]               List the projects of this account's runtime
  project add [DIR] [--yes] [--json]    Add a folder on this machine, by default the current one
  project add <ADDRESS> [--into DIR]    Clone a Git repository into DIR, by default the current folder, and add it
  project remove <DIR|name> [--yes]     Take a project off the list; its files and sessions stay`

export interface ProjectHost {
  call<T>(channel: string, ...params: unknown[]): Promise<T>
  /** Null without a terminal. */
  ask: ((question: string) => Promise<string>) | null
  out(text: string): void
  cwd: string
}

const printable = (text: string) => text.replace(/\p{C}/gu, '')
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

export function formatProjects(projects: RecentProject[]): string {
  if (!projects.length) return `No projects. Add one with "${CLI} project add DIR".\n` // i18n-ignore: operator CLI output
  const width = Math.max(...projects.map((project) => printable(project.name).length))
  return `${projects.map((project) => `${printable(project.name).padEnd(width)}  ${printable(project.path)}`).join('\n')}\n`
}

/** A name is only a convenience, so it must fit exactly one project. */
export function findProject(projects: RecentProject[], target: string, cwd: string): RecentProject {
  const folder = path.resolve(cwd, target)
  let real = folder
  try { real = fs.realpathSync(folder) } catch { /* a project can outlive its folder */ }
  const byPath = projects.find((project) => project.path === folder) ?? projects.find((project) => project.path === real)
  if (byPath) return byPath
  const named = projects.filter((project) => project.name === target)
  if (named.length > 1) throw new Error(`several projects are called ${target}; use the folder: ${named.map((project) => project.path).join(', ')}`) // i18n-ignore: operator CLI output
  if (!named[0]) throw new Error(`no project matches ${target}; see "${CLI} project list"`) // i18n-ignore: operator CLI output
  return named[0]
}

/** What the database deletes together with a project. */
async function attached(host: ProjectHost, project: RecentProject): Promise<{ plans: number; workflows: number }> {
  const [plans, overview] = await Promise.all([
    host.call<unknown[]>(IPC_CHANNELS.plansList, project.path),
    host.call<{ approvals: unknown[] }>(IPC_CHANNELS.workflowsInspect, project.path),
  ])
  return { plans: plans.length, workflows: overview.approvals.length }
}

const describe = ({ plans, workflows }: { plans: number; workflows: number }) =>
  [...(plans ? [count(plans, 'plan')] : []), ...(workflows ? [count(workflows, 'automatic workflow')] : [])].join(' and ') // i18n-ignore: operator CLI output

async function approve(host: ProjectHost, yes: boolean, warning: string, question: string): Promise<void> {
  host.out(`${warning}\n`)
  if (yes) return
  if (!host.ask) throw new Error('nothing was changed; pass --yes to go ahead') // i18n-ignore: operator CLI output
  if (!/^y(es)?$/i.test((await host.ask(`${question} [y/N] `)).trim())) throw new Error('nothing was changed') // i18n-ignore: operator CLI output
}

/** The projects that adding one more pushes off the list. Those with automatic workflows are never dropped. */
async function pushedOut(host: ProjectHost, projects: RecentProject[]): Promise<Array<{ project: RecentProject; plans: number }>> {
  if (projects.length < PROJECT_LIMIT) return []
  const known = await Promise.all(projects.map(async (project) => ({ project, ...await attached(host, project) })))
  return known.filter((entry) => !entry.workflows)
    .sort((a, b) => b.project.lastOpenedAt - a.project.lastOpenedAt)
    .slice(PROJECT_LIMIT - 1)
}

function clone(host: ProjectHost, url: string, folder: string, json: boolean): Promise<RecentProject> {
  if (!json) host.out(`cloning into ${printable(folder)}\n`) // i18n-ignore: operator CLI output
  return host.call<RecentProject>(IPC_CHANNELS.projectsClone, { url, parentDir: path.dirname(folder) })
}

export async function projectCommand(args: CliArgs, host: ProjectHost): Promise<void> {
  const [, sub = 'list', target, ...rest] = args.command
  const json = args.flags.has('json')
  const yes = args.flags.has('yes')
  if (!['list', 'add', 'remove'].includes(sub)) throw new Error(`unknown project command "${sub}"`) // i18n-ignore: operator CLI output
  if (rest.length) throw new Error(`project ${sub} takes one project at a time`) // i18n-ignore: operator CLI output
  if (sub === 'remove' && !target) throw new Error(`project remove needs a folder or a name from "${CLI} project list"`) // i18n-ignore: operator CLI output
  const projects = await host.call<RecentProject[]>(IPC_CHANNELS.projectsList)

  if (sub === 'list') {
    host.out(json ? `${JSON.stringify(projects)}\n` : formatProjects(projects))
    return
  }

  const into = args.flags.get('into')
  if (into !== undefined && sub !== 'add') throw new Error('--into belongs to project add') // i18n-ignore: operator CLI output
  if (into === true) throw new Error('--into needs a folder') // i18n-ignore: operator CLI output
  if (sub === 'add') {
    // A folder can have a colon in its name, and then it is the more likely meaning.
    const repository = target && isCloneUrl(target) && !fs.existsSync(path.resolve(host.cwd, target)) ? target : null
    if (into && !repository) throw new Error('--into needs the address of a Git repository, such as git@github.com:owner/repository.git') // i18n-ignore: operator CLI output
    const name = repository && cloneFolderName(repository)
    if (repository && !name) throw new Error(`${maskCredentials(repository)} does not name a repository`) // i18n-ignore: operator CLI output
    const folder = await host.call<ProjectFolderCheck>(IPC_CHANNELS.projectsCheckFolder, path.resolve(host.cwd, (repository ? into : target) ?? '.'))
    if (!folder.ok) throw new Error(folder.error)
    if (name) folder.path = path.join(folder.path, name)
    // Adding again would reset a name that somebody chose.
    const existing = projects.find((project) => project.path === folder.path)
    if (!existing) {
      const dropped = await pushedOut(host, projects)
      if (dropped.length) {
        const names = dropped.map(({ project, plans }) => `${printable(project.path)}${plans ? ` and its ${count(plans, 'plan')}` : ''}`).join(', ') // i18n-ignore: operator CLI output
        // Stdout stays one JSON document.
        await approve(json ? { ...host, out: (text) => process.stderr.write(text) } : host, yes,
          `AgentKeeper keeps the ${PROJECT_LIMIT} projects opened last. This one pushes out ${names}.`, 'Add it?') // i18n-ignore: operator CLI output
      }
    }
    const project = existing ?? await (repository ? clone(host, repository, folder.path, json) : host.call<RecentProject>(IPC_CHANNELS.projectsAdd, folder.path))
    host.out(json ? `${JSON.stringify(project)}\n` : `${existing ? 'already added' : 'added'} ${printable(project.name)}  ${printable(project.path)}\n`) // i18n-ignore: operator CLI output
    return
  }

  const project = findProject(projects, target!, host.cwd)
  const lost = describe(await attached(host, project))
  if (lost) await approve(host, yes, `Removing ${printable(project.path)} also deletes its ${lost} from AgentKeeper. This cannot be undone.`, 'Remove it?') // i18n-ignore: operator CLI output
  await host.call(IPC_CHANNELS.projectsRemove, project.path)
  host.out(`removed ${printable(project.name)}  ${printable(project.path)}\nIts files and sessions are still there.\n`) // i18n-ignore: operator CLI output
}
