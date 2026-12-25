/** The message of a failed call to the main process, without the prefix Electron adds. */
export function ipcErrorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
