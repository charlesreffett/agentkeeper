import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { returnedCode } from './remote-assignments'
import { getAssignment } from './session-assignments'
import { createWorktree, worktreeHead } from './worktrees'

const exec = promisify(execFile)

export interface IntegrationResult {
  worktreePath: string
  branch: string
  /** The parent commit the worktree started from. */
  base: string
  head: string
  merged: string[]
  conflict?: { id: string; ref: string; files: string[] }
  /** Not attempted because an earlier merge conflicted. */
  remaining: { id: string; ref: string }[]
  setup?: string
}

/** Merges returned commits into a new worktree at the parent's HEAD. The
 *  parent's own checkout and branch stay as they are. */
export async function integrateAssignments(
  parent: { localId: string; projectPath: string; worktreePath?: string | null }, ids: string[],
): Promise<IntegrationResult> {
  const sources = [...new Set(ids)].map(id => {
    const code = getAssignment(id)?.parentSessionId === parent.localId ? returnedCode(id) : undefined
    if (code?.state !== 'ready' || !code.ref) throw new Error(`Assignment ${id} has no returned commits ready to integrate.`) // i18n-ignore: MCP result
    return { id, ref: code.ref }
  })
  const base = await worktreeHead(parent.worktreePath ?? parent.projectPath)
  const { path: cwd, branch, setup } = await createWorktree(parent.projectPath, {
    baseRef: base, branchRequest: `agentkeeper/integrate-${sources[0]!.id.slice(0, 8)}`, createdBySession: parent.localId,
  })
  const git = async (...args: string[]) => (await exec('git', args, { cwd, maxBuffer: 10 * 1024 * 1024, timeout: 120_000 })).stdout
  const merged: string[] = []
  let conflict: IntegrationResult['conflict']
  for (const { id, ref } of sources) {
    try {
      await git('merge', '--ff', '--no-edit', ref)
      merged.push(id)
    } catch (error) {
      const files = (await git('diff', '--name-only', '--diff-filter=U', '-z')).split('\0').filter(Boolean)
      if (!files.length) throw new Error(`Could not merge ${ref} in ${cwd}: ${error instanceof Error ? error.message : String(error)}`) // i18n-ignore: MCP result
      conflict = { id, ref, files }
      break
    }
  }
  return {
    worktreePath: cwd, branch, base, head: await worktreeHead(cwd), merged, ...(conflict && { conflict }),
    remaining: sources.slice(merged.length + (conflict ? 1 : 0)), ...(setup && { setup: setup.outcome }),
  }
}
