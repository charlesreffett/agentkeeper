export interface RuntimeWorker {
  postMessage(message: unknown): void
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: 'message', listener: (message: any) => void): unknown
  once(event: 'exit', listener: (code: number) => void): unknown
  kill(): boolean
}

export type WorkerLauncher = (modulePath: string, serviceName: string) => RuntimeWorker

let launcher: WorkerLauncher | null = null

// Under Electron this is utilityProcess; a standalone runtime will fork Node.
export function setWorkerLauncher(next: WorkerLauncher): void {
  launcher = next
}

export function forkWorker(modulePath: string, serviceName: string): RuntimeWorker {
  if (!launcher) throw new Error('forkWorker() called before setWorkerLauncher()') // i18n-ignore: startup-order bug, never shown to users
  return launcher(modulePath, serviceName)
}
