import type { ProjectRemote, RecentProject } from './ipc-contract'

/** Names a repository the same way for `git@host:a/b.git`, `ssh://git@host/a/b` and `https://host/a/b`. */
export function remoteKey(url: string): string | null {
  const trimmed = url.trim()
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(trimmed)
  let host: string
  let path: string
  if (scp && !trimmed.includes('://')) {
    host = scp[1]!
    path = scp[2]!
  } else {
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol === 'file:' || !parsed.hostname) return null
      host = parsed.port && !['22', '443', '80'].includes(parsed.port) ? `${parsed.hostname}:${parsed.port}` : parsed.hostname
      path = parsed.pathname
    } catch {
      return null
    }
  }
  const repository = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
  return repository ? `${host}/${repository}`.toLowerCase() : null
}

// The runtime already resolved SSH host aliases for these, which differ per machine.
const PROVIDER_HOSTS: Record<string, string> = { github: 'github.com', gitlab: 'gitlab.com', bitbucket: 'bitbucket.org' }

function primaryRemote(remotes: ProjectRemote[]): ProjectRemote | undefined {
  return remotes.find((remote) => remote.name === 'origin') ?? remotes[0]
}

/** What links copies of a project on different machines; null when it has no remote another machine could share. */
export function projectLinkKey(project: Pick<RecentProject, 'remotes'>): string | null {
  const remote = primaryRemote(project.remotes ?? [])
  if (!remote) return null
  const host = remote.provider && PROVIDER_HOSTS[remote.provider]
  return host && remote.repository ? `${host}/${remote.repository}`.toLowerCase() : remoteKey(remote.url)
}

/** The address to clone a project from, as its own machine has it. */
export function cloneUrl(project: Pick<RecentProject, 'remotes'>): string | undefined {
  return primaryRemote(project.remotes ?? [])?.url
}

/** An address another machine can reach: no local path, no option, and no remote helper, which could run a command. */
export function isCloneUrl(url: string): boolean {
  return !!remoteKey(url) && !/^-|::|\s/.test(url) && (!url.includes('://') || /^(https?|ssh):\/\/[^-]/i.test(url))
}

export function cloneFolderName(url: string): string | null {
  const name = remoteKey(url) && url.trim().replace(/[/\\]+$/, '').split(/[/\\:]/).at(-1)!.replace(/\.git$/i, '')
  return name && /^[\w][\w.-]*$/.test(name) ? name : null
}

/** Whether an address is the project's repository, by any name its own machine uses for it. */
export function isSameRepository(url: string, project: Pick<RecentProject, 'remotes'>): boolean {
  const key = remoteKey(url)
  const main = primaryRemote(project.remotes ?? [])
  return !!key && (key === projectLinkKey(project) || (!!main && key === remoteKey(main.url)))
}
