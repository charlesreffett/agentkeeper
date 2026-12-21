import { t } from './translate'
import { spawn } from 'node:child_process'

/** Stream NUL-delimited paths so large ignored trees cannot overflow execFile.
 * Keep a bounded sample for the dialog, but count every path. */
export function previewCleanupFiles(cwd: string, args: string[], limit = 100): Promise<{ files: string[]; fileCount: number; error?: string }> {
  return new Promise(resolve => {
    const child = spawn('git', args, { cwd })
    child.stdout.setEncoding('utf8')
    const files: string[] = []
    let pending = ''
    let fileCount = 0
    child.stdout.on('data', (chunk: string) => {
      const paths = (pending + chunk).split('\0')
      pending = paths.pop() ?? ''
      for (const path of paths) {
        if (!path) continue
        fileCount++
        if (files.length < limit) files.push(path)
      }
    })
    child.stderr.resume()
    child.on('error', error => resolve({ files, fileCount, error: error.message }))
    child.on('close', code => resolve({
      files, fileCount, ...(code === 0 ? {} : { error: t('projectActions.cleanupEvidence.inventoryError', { code: String(code) }) }),
    }))
  })
}
