import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { writeFileAtomic } from '../atomic-file'
import { ENVIRONMENT_ID, type EnvironmentSsh } from '../../shared/environments'

export function environmentsDir(userData: string): string {
  return path.join(userData, 'environments')
}

function assertId(id: string): string {
  if (!ENVIRONMENT_ID.test(id)) throw new Error(`Invalid environment id ${JSON.stringify(id)}`) // i18n-ignore: programming error
  return id
}

export function environmentDir(root: string, id: string): string {
  return path.join(root, assertId(id))
}

function knownHostsFile(root: string, id: string): string {
  return path.join(environmentDir(root, id), 'known_hosts')
}

/** Host key alias: the pin follows the environment, not an address another machine may get later. */
export function hostKeyAlias(id: string): string {
  return `agentkeeper-${assertId(id)}`
}

/** Writes the environment's only acceptable host key to AgentKeeper's own file for it. */
export function pinHostKey(root: string, id: string, hostKey: string): void {
  fs.mkdirSync(environmentDir(root, id), { recursive: true, mode: 0o700 })
  writeFileAtomic(knownHostsFile(root, id), `${hostKeyAlias(id)} ${hostKey}\n`)
}

export function pinnedHostKey(root: string, id: string): string | null {
  try {
    return fs.readFileSync(knownHostsFile(root, id), 'utf8').trim().slice(hostKeyAlias(id).length + 1) || null
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

const keyFile = (root: string) => path.join(root, 'id_ed25519')

/** The key this AgentKeeper logs in to environments with. Returns its public half. */
export function ensureLoginKey(root: string): string {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  const key = keyFile(root)
  if (!fs.existsSync(key)) {
    const temp = fs.mkdtempSync(path.join(root, '.key-'))
    try {
      const fresh = path.join(temp, 'key')
      execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'agentkeeper', '-f', fresh], { stdio: ['ignore', 'ignore', 'pipe'] })
      // The desktop and its runtime share this folder; the first key wins.
      try { fs.linkSync(fresh, key) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  }
  const [type, blob] = execFileSync('ssh-keygen', ['-y', '-f', key], { encoding: 'utf8' }).trim().split(/\s+/)
  return `${type} ${blob} agentkeeper` // i18n-ignore: not user-facing
}

// ssh_config values: quoted because data folders contain spaces, and % starts a token.
function configPath(file: string): string {
  const portable = process.platform === 'win32' ? file.replaceAll('\\', '/') : file
  return `"${portable.replaceAll('%', '%%')}"`
}

/**
 * ssh options that trust exactly the pinned key. The user's ~/.ssh/config
 * still applies (a provider may need its ProxyCommand), so everything that
 * could widen trust or hand the environment the user's keys is set here;
 * the first value ssh sees wins.
 */
export function environmentSshOptions(root: string, id: string, identity: EnvironmentSsh['identity']): string[] {
  const options = [
    `UserKnownHostsFile=${configPath(knownHostsFile(root, id))}`,
    'GlobalKnownHostsFile=/dev/null',
    'KnownHostsCommand=none',
    `HostKeyAlias=${hostKeyAlias(id)}`,
    'StrictHostKeyChecking=yes',
    'VerifyHostKeyDNS=no',
    'UpdateHostKeys=no',
    'CheckHostIP=no',
    'ControlMaster=no',
    'ControlPath=none',
    'ForwardAgent=no',
    'ForwardX11=no',
    'ClearAllForwardings=yes',
    'PermitLocalCommand=no',
    ...(identity === 'agentkeeper'
      ? [`IdentityFile=${configPath(keyFile(root))}`, 'IdentitiesOnly=yes', 'IdentityAgent=none']
      : []),
  ]
  return options.flatMap((option) => ['-o', option])
}

export function sshTarget(ssh: Pick<EnvironmentSsh, 'host' | 'user' | 'port'>): string {
  return `ssh://${ssh.user}@${ssh.host.includes(':') ? `[${ssh.host}]` : ssh.host}:${ssh.port}`
}

export class HostKeyMismatchError extends Error {
  override name = 'HostKeyMismatchError'
}

export interface SshResult {
  code: number | null
  stdout: string
  stderr: string
}

export interface SshRun {
  /** A fixed script or validated words; ssh hands it to the remote shell. */
  remoteCommand: string
  /** Text for stdin, or a file to stream to it. */
  input?: string | { file: string }
  timeoutMs: number
  signal?: AbortSignal
}

const STDOUT_MAX = 1024 * 1024

export function runSsh(root: string, id: string, ssh: EnvironmentSsh, run: SshRun): Promise<SshResult> {
  const args = [
    '-T',
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=10',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    ...environmentSshOptions(root, id, ssh.identity),
    '--',
    sshTarget(ssh),
    run.remoteCommand,
  ]
  return new Promise((resolve, reject) => {
    if (run.signal?.aborted) return reject(new DOMException('Aborted', 'AbortError')) // i18n-ignore: not user-facing
    const child = spawn('ssh', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    child.stdout.on('data', (chunk: Buffer) => { if (stdout.length < STDOUT_MAX) stdout += chunk.toString('utf8') })
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-8192) })
    const timer = setTimeout(() => { timedOut = true; child.kill() }, run.timeoutMs)
    const onAbort = () => { child.kill() }
    run.signal?.addEventListener('abort', onAbort, { once: true })
    const done = () => {
      clearTimeout(timer)
      run.signal?.removeEventListener('abort', onAbort)
    }
    child.once('error', (error) => { done(); reject(error) })
    child.once('close', (code) => {
      done()
      if (run.signal?.aborted) return reject(new DOMException('Aborted', 'AbortError')) // i18n-ignore: not user-facing
      if (code === 255 && /host key verification failed/i.test(stderr)) return reject(new HostKeyMismatchError(stderr.trim()))
      resolve({ code: timedOut ? null : code, stdout, stderr: timedOut ? `${stderr}\ntimed out after ${Math.round(run.timeoutMs / 1000)} s`.trim() : stderr.trim() })
    })
    // The remote side may exit without reading its input.
    child.stdin.on('error', () => {})
    if (typeof run.input === 'object') {
      const source = fs.createReadStream(run.input.file)
      source.once('error', (error) => { child.kill(); done(); reject(error) })
      source.pipe(child.stdin)
    } else {
      child.stdin.end(run.input ?? '')
    }
  })
}
