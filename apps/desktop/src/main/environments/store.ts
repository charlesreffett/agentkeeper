import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { writeFileAtomic } from '../atomic-file'
import { t } from '../translate'
import type {
  EnvironmentOperation,
  EnvironmentProviderState,
  EnvironmentSsh,
  EnvironmentState,
  ResolvedEnvironmentRecipe,
} from '../../shared/environments'

export interface EnvironmentRecord {
  id: string
  name: string
  projectPath: string
  recipeId: string
  /** The recipe as trusted when it last ran, so an environment outlives edits to project.json. */
  recipe: ResolvedEnvironmentRecipe
  recipeHash: string
  state: EnvironmentState
  /** Set while a command runs. Still set at startup means the runtime died in the middle. */
  operation: { kind: EnvironmentOperation; startedAt: number; process: { pid: number; startedAt: string } | null } | null
  createdAt: number
  updatedAt: number
  ssh: EnvironmentSsh | null
  resource: string | null
  workspaces: string[]
  /** Command that starts agentkeeperd there; null until the check or install succeeded. */
  remoteCommand: string | null
  runtimeVersion: string | null
  lastCheck: { state: EnvironmentProviderState; at: number } | null
  error: string | null
  outputTail: string
  orphan: boolean
}

interface StateFile {
  version: 1
  revision: number
  environments: EnvironmentRecord[]
}

/**
 * Marks this AgentKeeper's machines at the provider. Kept apart from the
 * state file so leftovers can still be found after losing that one.
 */
export function ownerId(root: string): string {
  const file = path.join(root, 'owner')
  try {
    const saved = fs.readFileSync(file, 'utf8').trim()
    if (/^[0-9a-f]{16}$/.test(saved)) return saved
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const id = randomBytes(8).toString('hex')
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  writeFileAtomic(file, `${id}\n`)
  return id
}

/**
 * Lifecycle state in one atomic JSON file. The runtime's data-folder lock
 * makes it the only writer. An unreadable file stops every change instead of
 * starting empty: losing it would lose track of machines that cost money.
 */
export class EnvironmentStore {
  constructor(private readonly file: string) {}

  read(): StateFile {
    let text: string
    try {
      text = fs.readFileSync(this.file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, revision: 0, environments: [] }
      throw error
    }
    let parsed: Partial<StateFile> | null = null
    try { parsed = JSON.parse(text) as Partial<StateFile> } catch { /* reported below */ }
    if (parsed?.version !== 1 || !Number.isInteger(parsed.revision) || !Array.isArray(parsed.environments)) {
      throw new Error(t('environments.errors.stateUnreadable', { file: this.file }))
    }
    return parsed as StateFile
  }

  get revision(): number {
    return this.read().revision
  }

  list(): EnvironmentRecord[] {
    return this.read().environments
  }

  get(id: string): EnvironmentRecord | null {
    return this.list().find((record) => record.id === id) ?? null
  }

  insert(record: EnvironmentRecord): void {
    this.write((records) => {
      if (records.some((existing) => existing.id === record.id)) throw new Error(`Duplicate environment ${record.id}`) // i18n-ignore: programming error
      return [...records, record]
    })
  }

  update(id: string, patch: Partial<EnvironmentRecord>, now = Date.now()): EnvironmentRecord {
    let updated: EnvironmentRecord | null = null
    this.write((records) => records.map((record) => {
      if (record.id !== id) return record
      updated = { ...record, ...patch, id, updatedAt: now }
      return updated
    }))
    if (!updated) throw new Error(t('environments.errors.notFound', { id }))
    return updated
  }

  remove(id: string): void {
    this.write((records) => records.filter((record) => record.id !== id))
  }

  private write(change: (records: EnvironmentRecord[]) => EnvironmentRecord[]): void {
    const current = this.read()
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    const next: StateFile = { version: 1, revision: current.revision + 1, environments: change(current.environments) }
    writeFileAtomic(this.file, `${JSON.stringify(next, null, 2)}\n`)
  }
}
