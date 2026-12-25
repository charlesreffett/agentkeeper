import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CLI_CLIENT, dialStdioBridge, PROTOCOL_VERSION, RuntimeClient } from '@agentkeeper/runtime'
import { t } from '../translate'
import { LOCAL_RUNTIME_ID } from '../../shared/runtime-identity'
import { internalMethod } from '../../shared/runtime-protocol'
import type { EnvironmentRepository, EnvironmentSsh } from '../../shared/environments'
import { sshArgs } from '../runtime-ssh'
import { environmentConnection } from './connection'
import type { RuntimeActivity } from './runtime-activity'
import { HostKeyMismatchError, runSsh, type SshResult, type SshRun } from './ssh'

export interface InstalledRuntime {
  remoteCommand: string
  version: string
}

export interface WorkInspection {
  repositories: EnvironmentRepository[]
  incomplete: boolean
}

export interface RemoteActivity {
  running: boolean
  /** Sessions that are working or waiting for an answer. */
  activeSessions: number
  clients: number
  /** Changes whenever the runtime there did anything. */
  seq: number
}

/** Everything AgentKeeper does inside an environment, over ssh with the pinned key. */
export interface EnvironmentRemote {
  waitForSsh(id: string, ssh: EnvironmentSsh, signal: AbortSignal): Promise<void>
  ensureRuntime(id: string, ssh: EnvironmentSsh, signal: AbortSignal): Promise<InstalledRuntime>
  inspectWork(id: string, ssh: EnvironmentSsh, workspaces: string[], signal?: AbortSignal): Promise<WorkInspection>
  activity(id: string, ssh: EnvironmentSsh, remoteCommand: string): Promise<RemoteActivity>
}

const REPOSITORY_LIMIT = 200

// Runs as `sh -s -- [folder...]` with this on stdin, so nothing is interpolated.
// A linked worktree shares its branches with the main checkout; only its own
// HEAD is counted there. i18n-ignore: shell script
const INSPECT_SCRIPT = `
command -v git >/dev/null 2>&1 || { echo nogit; exit 0; }
GIT_OPTIONAL_LOCKS=0; export GIT_OPTIONAL_LOCKS
tab=$(printf '\\t')
find "$HOME" "$@" -maxdepth 7 \\( -name node_modules -o -name .cache \\) -prune -o -name .git -prune -print 2>/dev/null | head -n ${REPOSITORY_LIMIT + 1} | while IFS= read -r git; do
  repo=\${git%/.git}
  if ! status=$(git -C "$repo" status --porcelain 2>/dev/null); then echo "unreadable$tab$repo"; continue; fi
  uncommitted=$(printf '%s' "$status" | grep -c '^')
  if [ -d "$git" ]; then
    unpushed=$(git -C "$repo" log --format=%H --branches HEAD --not --remotes 2>/dev/null | grep -c '^')
    stashes=$(git -C "$repo" stash list 2>/dev/null | grep -c '^')
  else
    unpushed=$(git -C "$repo" log --format=%H HEAD --not --remotes 2>/dev/null | grep -c '^')
    stashes=0
  fi
  echo "repo$tab$uncommitted$tab$unpushed$tab$stashes$tab$repo"
done
echo end
`

export function parseInspection(stdout: string): WorkInspection {
  const lines = stdout.split('\n')
  const repositories: EnvironmentRepository[] = []
  let seen = 0
  for (const line of lines) {
    const [kind, ...rest] = line.split('\t')
    if (kind === 'unreadable') {
      seen++
      repositories.push({ path: rest.join('\t'), uncommitted: 0, unpushed: 0, stashes: 0, unreadable: true })
    } else if (kind === 'repo') {
      seen++
      const [uncommitted, unpushed, stashes] = rest.slice(0, 3).map(Number) as [number, number, number]
      if (uncommitted || unpushed || stashes) repositories.push({ path: rest.slice(3).join('\t'), uncommitted, unpushed, stashes })
    }
  }
  repositories.sort((a, b) => a.path.localeCompare(b.path))
  return { repositories, incomplete: !lines.includes('end') || seen > REPOSITORY_LIMIT }
}

/** Login shells may print a banner first, so the answer is the last JSON line. */
function lastJson<T>(stdout: string): T | null {
  for (const line of stdout.trim().split('\n').reverse()) {
    if (!line.startsWith('{')) continue
    try { return JSON.parse(line) as T } catch { /* keep looking */ }
  }
  return null
}

function packageFolders(userData: string, packaged: boolean): string[] {
  const folders = [process.env['AGENTKEEPER_RUNTIME_PACKAGES'], path.join(userData, 'runtime-packages')].filter((dir): dir is string => Boolean(dir))
  if (!packaged) {
    for (let dir = path.dirname(fileURLToPath(import.meta.url)); dir !== path.dirname(dir); dir = path.dirname(dir)) {
      if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) { folders.push(path.join(dir, 'dist', 'runtime')); break }
    }
  }
  return folders
}

export interface SshRemoteOptions {
  root: string
  userData: string
  version: string
  packaged: boolean
  ssh?: typeof runSsh
  sshWaitMs?: number
}

const ARCHITECTURES: Record<string, string> = { aarch64: 'arm64', arm64: 'arm64', x86_64: 'x64', amd64: 'x64' }

export class SshEnvironmentRemote implements EnvironmentRemote {
  constructor(private readonly options: SshRemoteOptions) {}

  private run(id: string, ssh: EnvironmentSsh, run: SshRun): Promise<SshResult> {
    return (this.options.ssh ?? runSsh)(this.options.root, id, ssh, run)
  }

  async waitForSsh(id: string, ssh: EnvironmentSsh, signal: AbortSignal): Promise<void> {
    const started = Date.now()
    const wait = this.options.sshWaitMs ?? 90_000
    for (;;) {
      // A wrong host key throws and is never retried.
      const result = await this.run(id, ssh, { remoteCommand: 'true', timeoutMs: 20_000, signal }).catch((error: unknown) => {
        if (error instanceof HostKeyMismatchError) throw new Error(t('environments.errors.hostKeyMismatch', { host: ssh.host }))
        throw error
      })
      if (result.code === 0) return
      // Cloud machines may accept connections shortly before they install the key, but not for long.
      const limit = /permission denied/i.test(result.stderr) ? Math.min(wait, 25_000) : wait
      if (Date.now() - started >= limit) throw new Error(t('environments.errors.sshUnreachable', { host: ssh.host, detail: result.stderr }))
      await new Promise((resolve) => setTimeout(resolve, 1_000))
    }
  }

  private async answers(id: string, ssh: EnvironmentSsh, command: string, signal: AbortSignal): Promise<InstalledRuntime | null> {
    const result = await this.run(id, ssh, { remoteCommand: `${command} version --json`, timeoutMs: 30_000, signal })
    const parsed = result.code === 0 ? lastJson<{ version?: unknown; protocol?: unknown }>(result.stdout) : null
    return parsed?.protocol === PROTOCOL_VERSION && typeof parsed.version === 'string' ? { remoteCommand: command, version: parsed.version } : null
  }

  async ensureRuntime(id: string, ssh: EnvironmentSsh, signal: AbortSignal): Promise<InstalledRuntime> {
    const { version } = this.options
    if (!/^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/.test(version)) throw new Error(`Unusable version ${version}`) // i18n-ignore: build error
    const own = `~/.agentkeeper/runtime/${version}/bin/agentkeeperd` // i18n-ignore: not user-facing
    for (const command of [ssh.command ?? 'agentkeeperd', own]) {
      const found = await this.answers(id, ssh, command, signal)
      if (found) return found
    }
    const uname = await this.run(id, ssh, { remoteCommand: 'uname -sm', timeoutMs: 30_000, signal })
    const [system, machine] = (uname.stdout.trim().split('\n').pop() ?? '').split(' ')
    const platform = system === 'Linux' ? 'linux' : system === 'Darwin' ? 'darwin' : null
    const arch = ARCHITECTURES[machine ?? '']
    if (!platform || !arch) throw new Error(t('environments.errors.unsupportedPlatform', { platform: uname.stdout.trim() || uname.stderr }))
    const name = `agentkeeperd-${version}-${platform}-${arch}.tar.gz`
    const folders = packageFolders(this.options.userData, this.options.packaged)
    const tarball = folders.map((folder) => path.join(folder, name)).find((file) => fs.existsSync(file))
    if (!tarball) throw new Error(t('environments.errors.noPackage', { name, folder: path.join(this.options.userData, 'runtime-packages') }))
    const install = [
      'set -e',
      `dir="$HOME/.agentkeeper/runtime/${version}"`,
      'mkdir -p "$HOME/.agentkeeper/runtime"', // i18n-ignore: not user-facing
      'temp=$(mktemp -d "$HOME/.agentkeeper/runtime/.install.XXXXXX")', // i18n-ignore: not user-facing
      'trap "rm -rf \\"$temp\\"" EXIT', // i18n-ignore: not user-facing
      'tar -xzf - -C "$temp" --strip-components=1', // i18n-ignore: not user-facing
      '"$temp/bin/agentkeeperd" version >/dev/null',
      'chmod 755 "$temp"', // i18n-ignore: not user-facing
      'rm -rf "$dir"',
      'mv "$temp" "$dir"',
    ].join('; ')
    const installed = await this.run(id, ssh, { remoteCommand: `sh -c '${install}'`, input: { file: tarball }, timeoutMs: 10 * 60_000, signal })
    const ready = installed.code === 0 ? await this.answers(id, ssh, own, signal) : null
    if (!ready) throw new Error(t('environments.errors.installFailed', { detail: installed.stderr || `exit ${installed.code}` }))
    return ready
  }

  async inspectWork(id: string, ssh: EnvironmentSsh, workspaces: string[], signal?: AbortSignal): Promise<WorkInspection> {
    const result = await this.run(id, ssh, { remoteCommand: ['sh -s --', ...workspaces].join(' '), input: INSPECT_SCRIPT, timeoutMs: 60_000, ...(signal ? { signal } : {}) })
    if (result.code === 255) throw new Error(result.stderr)
    return parseInspection(result.stdout)
  }

  async activity(id: string, ssh: EnvironmentSsh, remoteCommand: string): Promise<RemoteActivity> {
    const profile = ssh.profile ? ` --profile ${ssh.profile}` : ''
    const result = await this.run(id, ssh, { remoteCommand: `${remoteCommand} status --json${profile}`, timeoutMs: 30_000 })
    const status = lastJson<{ running?: boolean; seq?: number; clients?: Array<{ name?: string }> }>(result.stdout)
    if (!status || typeof status.running !== 'boolean') throw new Error(result.stderr || `exit ${result.code}`) // i18n-ignore: not user-facing
    if (!status.running) return { running: false, activeSessions: 0, clients: 0, seq: 0 }
    const { activeSessions, devices } = await this.runtimeActivity(id, ssh, remoteCommand)
    return {
      running: true,
      activeSessions,
      // Only older versions list the connection of `status` itself; none count paired devices.
      clients: (status.clients ?? []).filter((client) => client.name !== CLI_CLIENT).length + devices,
      seq: status.seq ?? 0,
    }
  }

  private async runtimeActivity(id: string, ssh: EnvironmentSsh, remoteCommand: string): Promise<RuntimeActivity> {
    const connection = environmentConnection({ id, name: id, ssh, remoteCommand }, LOCAL_RUNTIME_ID)
    const client = new RuntimeClient({
      dial: () => dialStdioBridge({ command: 'ssh', args: sshArgs(connection, this.options.root), timeoutMs: 30_000 }),
      client: { name: 'environments', capabilities: [] },
      topics: [],
      onEvent: () => {},
      onSnapshot: () => {},
      waitForConnectionMs: 30_000,
    })
    try {
      void client.start().catch(() => {})
      return await client.call(internalMethod('environmentService', 'activity'), [], { timeoutMs: 30_000 }) as RuntimeActivity
    } finally {
      client.stop()
    }
  }
}
