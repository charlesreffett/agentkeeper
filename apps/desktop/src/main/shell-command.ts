import { execFile, type ChildProcess } from 'node:child_process'

export const KILL_GRACE_MS = 5_000

export function shellInvocation(command: string, platform: NodeJS.Platform = process.platform): { file: string; args: string[] } {
  if (platform === 'win32') {
    return { file: process.env['ComSpec'] || 'cmd.exe', args: ['/d', '/s', '/c', command] }
  }
  // A login shell picks up the PATH a GUI-launched app lacks (nvm, pnpm, cargo).
  const shell = process.env['SHELL'] || '/bin/sh'
  return { file: shell, args: ['-lc', command] }
}

export function killTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {})
    return
  }
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    child.kill('SIGTERM')
  }
  const timer = setTimeout(() => {
    try { process.kill(-child.pid!, 'SIGKILL') } catch { /* already gone */ }
  }, KILL_GRACE_MS)
  timer.unref()
}
