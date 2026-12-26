import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

// sun_path is 104 bytes on macOS and 108 on Linux, including the NUL.
const MAX_SOCKET_PATH = 100

export const RUNTIME_DIRECTORY = 'runtime'
export const LOCK_FILE = 'agentkeeperd.lock'
export const TOKEN_FILE = 'agentkeeperd.token'
const SOCKET_FILE = 'agentkeeperd.sock'

export function runtimeDirectory(dataDir: string): string {
  return path.join(dataDir, RUNTIME_DIRECTORY)
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16)
}

/** Creates the directory if needed and refuses one that others can enter. */
export function ensurePrivateDirectory(dir: string, platform: NodeJS.Platform = process.platform): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (platform === 'win32') return
  fs.chmodSync(dir, 0o700)
  const stat = fs.statSync(dir)
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
    throw new Error(`Runtime directory ${dir} is owned by uid ${stat.uid}, not the current user`)
  }
  if ((stat.mode & 0o077) !== 0) throw new Error(`Runtime directory ${dir} is accessible to other users`)
}

/**
 * The socket lives in the data folder. A data folder whose path is too long
 * for a Unix socket gets one in a per-user private directory under the
 * system temp folder instead; the lock file records the actual path.
 */
export function runtimeSocketPath(dataDir: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return `\\\\.\\pipe\\agentkeeperd-${digest(path.resolve(dataDir).toLowerCase())}`
  const preferred = path.join(runtimeDirectory(dataDir), SOCKET_FILE)
  if (Buffer.byteLength(preferred) <= MAX_SOCKET_PATH) return preferred
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0
  return path.join(os.tmpdir(), `agentkeeper-${uid}`, `${digest(path.resolve(dataDir))}.sock`)
}

function connectable(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.connect(socketPath)
    probe.once('connect', () => { probe.destroy(); resolve(true) })
    probe.once('error', () => resolve(false))
  })
}

/**
 * Listens with the socket readable and writable only by its owner. The
 * directory is 0700 as well, so no other user can reach the socket even in
 * the moment before chmod. Node exposes no peer-credential API
 * (SO_PEERCRED / getpeereid), so the same-user check is the file system's.
 */
export async function listenPrivate(server: net.Server, socketPath: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (platform !== 'win32') {
    ensurePrivateDirectory(path.dirname(socketPath), platform)
    if (fs.existsSync(socketPath)) {
      if (await connectable(socketPath)) throw new Error(`A runtime is already listening on ${socketPath}`)
      fs.rmSync(socketPath, { force: true })
    }
  }
  // No process.umask() here: it is process-wide and would leak into every
  // child spawned while listen is pending (a harness CLI then creates its own
  // folders as 0600). The 0700 directory already keeps other users out.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, () => {
      server.off('error', reject)
      resolve()
    })
  })
  if (platform !== 'win32') fs.chmodSync(socketPath, 0o600)
}

/** A fresh bearer secret per runtime start, readable only by its owner. */
export function writeTokenFile(dir: string): string {
  const token = randomBytes(32).toString('hex')
  const file = path.join(dir, TOKEN_FILE)
  fs.rmSync(file, { force: true })
  fs.writeFileSync(file, token, { mode: 0o600, flag: 'wx' })
  return token
}

export function readTokenFile(dir: string): string {
  return fs.readFileSync(path.join(dir, TOKEN_FILE), 'utf8').trim()
}
