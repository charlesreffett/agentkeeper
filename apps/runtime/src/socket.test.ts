import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ensurePrivateDirectory, listenPrivate, readTokenFile, runtimeDirectory, runtimeSocketPath, writeTokenFile } from './socket'

const posix = process.platform !== 'win32'
const dirs: string[] = []
const servers: net.Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve))
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function dataDir(): string {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ak-sock-'))
  dirs.push(dir)
  return dir
}

describe('runtime socket', () => {
  it.runIf(posix)('listens on a 0600 socket inside a 0700 directory', async () => {
    const socketPath = runtimeSocketPath(dataDir())
    const server = net.createServer()
    servers.push(server)
    await listenPrivate(server, socketPath)
    expect(fs.statSync(socketPath).mode & 0o777).toBe(0o600)
    expect(fs.statSync(path.dirname(socketPath)).mode & 0o777).toBe(0o700)
    expect(fs.statSync(socketPath).uid).toBe(process.getuid!())
  })

  it.runIf(posix)('leaves the process umask alone while listening, so children create normal folders', async () => {
    const socketPath = runtimeSocketPath(dataDir())
    const server = net.createServer()
    servers.push(server)
    const before = process.umask()
    const listening = listenPrivate(server, socketPath)
    // Work that runs while listen is pending (a harness CLI spawned at startup)
    // must see the user's umask, or its folders come out 0600.
    expect(process.umask()).toBe(before)
    const childUmask = execFileSync('sh', ['-c', 'umask'], { encoding: 'utf8' }).trim()
    expect(parseInt(childUmask, 8)).toBe(before)
    const folder = path.join(path.dirname(path.dirname(socketPath)), 'made-while-listening')
    fs.mkdirSync(folder)
    expect(fs.statSync(folder).mode & 0o777).toBe(0o777 & ~before)
    await listening
    expect(fs.statSync(socketPath).mode & 0o777).toBe(0o600)
  })

  it.runIf(posix)('tightens a directory others could enter', () => {
    const dir = path.join(dataDir(), 'runtime')
    fs.mkdirSync(dir, { mode: 0o755 })
    fs.chmodSync(dir, 0o755)
    ensurePrivateDirectory(dir)
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700)
  })

  it.runIf(posix)('replaces a stale socket file but refuses a live one', async () => {
    const socketPath = runtimeSocketPath(dataDir())
    const first = net.createServer()
    servers.push(first)
    await listenPrivate(first, socketPath)
    const second = net.createServer()
    await expect(listenPrivate(second, socketPath)).rejects.toThrow(/already listening/)
    await new Promise((resolve) => first.close(resolve))
    servers.length = 0
    fs.writeFileSync(socketPath, '')
    const third = net.createServer()
    servers.push(third)
    await listenPrivate(third, socketPath)
  })

  it('falls back to a private temp path when the data folder path is too long for a socket', () => {
    const long = path.join(os.tmpdir(), 'x'.repeat(120))
    const socketPath = runtimeSocketPath(long, 'darwin')
    expect(Buffer.byteLength(socketPath)).toBeLessThanOrEqual(100)
    expect(socketPath).not.toContain('x'.repeat(120))
    expect(runtimeSocketPath(long, 'darwin')).toBe(socketPath)
    expect(runtimeSocketPath('/data', 'darwin')).toBe(path.join(runtimeDirectory('/data'), 'agentkeeperd.sock'))
  })

  it('uses a named pipe per data folder on Windows', () => {
    expect(runtimeSocketPath('C:\\Users\\a\\AppData', 'win32')).toMatch(/^\\\\\.\\pipe\\agentkeeperd-[0-9a-f]{16}$/)
    expect(runtimeSocketPath('C:\\Users\\a\\AppData', 'win32')).not.toBe(runtimeSocketPath('C:\\Users\\b\\AppData', 'win32'))
  })

  it.runIf(posix)('writes a fresh 0600 token per start', () => {
    const dir = dataDir()
    const first = writeTokenFile(dir)
    const second = writeTokenFile(dir)
    expect(second).not.toBe(first)
    expect(readTokenFile(dir)).toBe(second)
    expect(fs.statSync(path.join(dir, 'agentkeeperd.token')).mode & 0o777).toBe(0o600)
  })
})
