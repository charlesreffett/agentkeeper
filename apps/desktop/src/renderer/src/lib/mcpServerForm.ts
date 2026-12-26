import type { McpServerEntry, McpServerType } from '@shared/ipc-contract'

export interface PairRow { key: string; value: string }

/** The editable shape of a server: lists are rows, so an argument may contain spaces. */
export interface McpServerForm {
  name: string
  type: McpServerType
  command: string
  args: string[]
  env: PairRow[]
  envPassthrough: string[]
  cwd: string
  url: string
  headers: PairRow[]
  enabledByDefault: boolean
}

export type McpFormError = 'nameRequired' | 'commandRequired' | 'urlRequired' | 'keyRequired'

const rows = (record?: Record<string, string>): PairRow[] => Object.entries(record ?? {}).map(([key, value]) => ({ key, value }))
const filled = (values: string[]) => values.filter((value) => value.trim())
const record = (pairs: PairRow[]) => Object.fromEntries(pairs.filter(({ key }) => key.trim()).map(({ key, value }) => [key.trim(), value]))

export function toMcpForm(entry?: McpServerEntry): McpServerForm {
  return {
    name: entry?.name ?? '',
    type: entry?.type ?? 'stdio',
    command: entry?.command ?? '',
    args: [...(entry?.args ?? [])],
    env: rows(entry?.env),
    envPassthrough: [...(entry?.envPassthrough ?? [])],
    cwd: entry?.cwd ?? '',
    url: entry?.url ?? '',
    headers: rows(entry?.headers),
    enabledByDefault: entry?.enabledByDefault ?? true,
  }
}

export function mcpFormError(form: McpServerForm): McpFormError | null {
  if (!form.name.trim()) return 'nameRequired'
  if (form.type === 'stdio' && !form.command.trim()) return 'commandRequired'
  if (form.type !== 'stdio' && !form.url.trim()) return 'urlRequired'
  const pairs = form.type === 'stdio' ? form.env : form.headers
  return pairs.some(({ key, value }) => !key.trim() && value.trim()) ? 'keyRequired' : null
}

/** The entry to store: blank rows and the fields of the other transport are left out. */
export function fromMcpForm(id: string, form: McpServerForm): McpServerEntry {
  const common = { id, name: form.name.trim(), type: form.type, enabledByDefault: form.enabledByDefault }
  if (form.type !== 'stdio') return { ...common, url: form.url.trim(), headers: record(form.headers) }
  const cwd = form.cwd.trim()
  return {
    ...common,
    command: form.command.trim(),
    args: filled(form.args),
    env: record(form.env),
    envPassthrough: filled(form.envPassthrough).map((name) => name.trim()),
    ...(cwd ? { cwd } : {}),
  }
}
