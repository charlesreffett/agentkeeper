import fs from 'node:fs'

const MAX_LOG_BYTES = 5 * 1024 * 1024

/**
 * The desktop reads this process's output through pipes. Once it quits and
 * leaves the runtime running they are broken, and an unhandled EPIPE would
 * end the runtime, so output goes to a file from then on.
 */
export function outliveOutputPipes(file: string, streams: readonly NodeJS.WriteStream[] = [process.stdout, process.stderr]): () => void {
  let redirected = false
  const redirect = () => {
    if (redirected) return
    redirected = true
    let log: number | null = null
    try {
      const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0
      log = fs.openSync(file, size > MAX_LOG_BYTES ? 'w' : 'a', 0o600)
    } catch { /* Without a log file the output is dropped. */ }
    for (const stream of streams) {
      stream.write = ((chunk: string | Uint8Array, encoding?: unknown, callback?: unknown) => {
        try {
          if (log !== null) fs.writeSync(log, typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
        } catch { /* A full disk must not stop the agents. */ }
        const done = typeof encoding === 'function' ? encoding : callback
        if (typeof done === 'function') process.nextTick(done as () => void)
        return true
      }) as typeof stream.write
    }
  }
  for (const stream of streams) stream.on('error', redirect)
  return redirect
}
