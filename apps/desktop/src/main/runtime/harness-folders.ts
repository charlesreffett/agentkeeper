import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export interface HarnessFolderRepair {
  path: string
  from: number
  /** Set when chmod failed; the folder still needs the printed fix. */
  error?: string
  /** Found by a dry run and left as it is. */
  pending?: boolean
}

interface RepairOptions {
  home?: string
  env?: NodeJS.ProcessEnv
  uid?: number
  /** Depth below each harness home to check. Transcripts live two levels down. */
  depth?: number
  /** Report without changing anything. */
  dryRun?: boolean
}

export function harnessHomes(home = os.homedir(), env: NodeJS.ProcessEnv = process.env): string[] {
  return [env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), env.CODEX_HOME || path.join(home, '.codex')]
}

// Earlier runtime builds set umask 0177 while binding the socket, so harness
// CLIs spawned at startup created their folders as 0600. A folder its owner
// cannot enter breaks session resume ("No conversation found"), so give the
// owner rwx back on folders this account owns.
export function repairHarnessFolders(options: RepairOptions = {}): HarnessFolderRepair[] {
  const uid = options.uid ?? process.getuid?.()
  if (uid === undefined || process.platform === 'win32') return []
  const repairs: HarnessFolderRepair[] = []
  const visit = (dir: string, depth: number) => {
    let stat: fs.Stats
    try { stat = fs.lstatSync(dir) } catch { return }
    if (!stat.isDirectory() || stat.uid !== uid) return
    const mode = stat.mode & 0o777
    if ((mode & 0o700) !== 0o700) {
      if (options.dryRun) {
        repairs.push({ path: dir, from: mode, pending: true })
        return
      }
      try {
        fs.chmodSync(dir, mode | 0o700)
        repairs.push({ path: dir, from: mode })
      } catch (error) {
        repairs.push({ path: dir, from: mode, error: error instanceof Error ? error.message : String(error) })
        return
      }
    }
    if (depth <= 0) return
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) if (entry.isDirectory()) visit(path.join(dir, entry.name), depth - 1)
  }
  for (const home of harnessHomes(options.home, options.env)) visit(home, options.depth ?? 2)
  return repairs
}

export function describeRepairs(repairs: HarnessFolderRepair[]): string[] {
  return repairs.map((repair) => {
    const from = repair.from.toString(8).padStart(3, '0')
    if (repair.pending) return `warning: ${repair.path} is mode ${from}, so its owner cannot use it and harness sessions there fail to resume. Fix it with: chmod u+rwx '${repair.path}' (the runtime also repairs it when it starts)` // i18n-ignore: operator CLI output
    return repair.error
      ? `[runtime] ${repair.path} is mode ${from}, so its owner cannot use it, and fixing it failed (${repair.error}). Fix it with: chmod u+rwx '${repair.path}'` // i18n-ignore: operator log
      : `[runtime] repaired ${repair.path}: mode ${from} → ${(repair.from | 0o700).toString(8)} (its owner could not enter it)` // i18n-ignore: operator log
  })
}
