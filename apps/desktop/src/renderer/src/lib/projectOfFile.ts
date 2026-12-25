import { runtimeOf, scopeRef, type ProjectScope } from '@shared/runtime-identity'

const FOLDER = '/.agentkeeper/'

/** Where a role or agency file belongs, read from its own path: the page can show items of any project and machine. */
export function projectOfFile({ scope, path }: { scope: 'project' | 'global'; path: string }): ProjectScope {
  const end = path.lastIndexOf(FOLDER)
  return scope === 'project' && end > 0 ? path.slice(0, end) : scopeRef(runtimeOf(path), null)
}
