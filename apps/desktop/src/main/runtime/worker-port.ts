// Workers run under Electron's utilityProcess (parentPort) or, inside the
// runtime process, under child_process.fork (process.send).
export interface WorkerPort {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onMessage(listener: (message: any) => void): void
  postMessage(message: unknown): void
}

export const FORKED_WORKER_ENV = 'AGENTKEEPER_FORKED_WORKER'

const DETACHED: WorkerPort = { onMessage: () => {}, postMessage: () => {} }

export function workerPort(): WorkerPort {
  const parentPort = (process as { parentPort?: { on(event: 'message', fn: (event: { data: unknown }) => void): void; postMessage(message: unknown): void } }).parentPort
  if (parentPort) {
    return {
      onMessage: (listener) => parentPort.on('message', ({ data }) => listener(data)),
      postMessage: (message) => parentPort.postMessage(message),
    }
  }
  // Any forked process has an IPC channel (a test runner's pool, for one);
  // only answer on it when the runtime started this process as a worker.
  if (process.env[FORKED_WORKER_ENV] !== '1') return DETACHED
  // A runtime that is killed outright cannot stop its workers; losing the
  // channel is the only sign, and nobody is left to read the result.
  process.once('disconnect', () => process.exit(0))
  return {
    onMessage: (listener) => { process.on('message', listener) },
    postMessage: (message) => { if (process.connected) process.send?.(message) },
  }
}
