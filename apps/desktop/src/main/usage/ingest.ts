import type Database from 'better-sqlite3'
import type { HarnessUsageRecord } from '@agentkeeper/core'
import type { ModelPricing } from '../pricing'

type Sqlite = InstanceType<typeof Database>

const HOUR_MS = 3_600_000
const CHANNELS = ['uncached_input', 'cache_read', 'cache_write_5m', 'cache_write_1h', 'output', 'reasoning'] as const
type Channel = (typeof CHANNELS)[number]
type Counts = Record<Channel, number>

export interface Attribution {
  projectKey: string
  source: 'agentkeeper' | 'external'
  roleKey: string
  agencyKey: string
}

// Worktree layouts used by Claude Code (`<repo>/.claude/worktrees/<name>`) and
// AgentKeeper (`<repo>--worktrees/<branch>`): usage there belongs to the repo.
const WORKTREE_MARKERS = ['/.claude/worktrees/', '--worktrees/']

export function repoRoot(cwd: string | null): string | null {
  if (!cwd) return null
  for (const marker of WORKTREE_MARKERS) {
    const i = cwd.indexOf(marker)
    if (i > 0) return cwd.slice(0, i)
  }
  return cwd
}

interface AgentLink {
  projectPath: string | null
  roleId: string | null
  agencyId: string | null
}

/** Snapshot of AgentKeeper's own sessions and projects, taken once per scan,
 *  used to attribute transcript records to project/role/agency. */
export class Attributor {
  private readonly bySdkSession = new Map<string, AgentLink>()
  private readonly projectPaths: string[]

  constructor(sqlite: Sqlite) {
    const rows = sqlite.prepare(`
      SELECT a.sdk_session_id AS sdk, a.role_id AS roleId, s.project_path AS projectPath, s.agency_id AS agencyId
      FROM agents a JOIN sessions s ON s.local_id = a.session_local_id
      WHERE a.sdk_session_id IS NOT NULL
    `).all() as Array<{ sdk: string; roleId: string | null; projectPath: string | null; agencyId: string | null }>
    for (const row of rows) this.bySdkSession.set(row.sdk, row)
    this.projectPaths = (sqlite.prepare('SELECT path FROM projects').all() as Array<{ path: string }>)
      .map((r) => r.path)
      .sort((a, b) => b.length - a.length)
  }

  private projectFor(cwd: string | null): string | null {
    if (!cwd) return null
    for (const p of this.projectPaths) {
      // `<project>--worktrees/<branch>` is AgentKeeper's sibling worktree layout.
      if (cwd === p || cwd.startsWith(`${p}/`) || cwd.startsWith(`${p}--worktrees/`)) return p
    }
    return null
  }

  attribute(record: HarnessUsageRecord): Attribution {
    const link = record.sessionId ? this.bySdkSession.get(record.sessionId) : undefined
    if (link) {
      return {
        projectKey: link.projectPath ?? this.projectFor(record.cwd) ?? '',
        source: 'agentkeeper',
        roleKey: link.roleId ?? '',
        agencyKey: link.agencyId ?? '',
      }
    }
    return { projectKey: this.projectFor(record.cwd) ?? repoRoot(record.cwd) ?? '', source: 'external', roleKey: '', agencyKey: '' }
  }
}

function costOf(c: Counts, p: ModelPricing): number {
  return (
    c.uncached_input * p.input +
    c.cache_read * p.cacheRead +
    c.cache_write_5m * p.cacheWrite5m +
    c.cache_write_1h * p.cacheWrite1h +
    // Reasoning is already inside output for both Anthropic and OpenAI usage.
    c.output * p.output
  ) / 1_000_000
}

function processed(c: Counts): number {
  return c.uncached_input + c.cache_read + c.cache_write_5m + c.cache_write_1h + c.output
}

export class UsageIngest {
  private readonly getSeen
  private readonly putSeen
  private readonly addHourly
  private readonly addSession

  constructor(
    private readonly sqlite: Sqlite,
    private readonly price: (model: string) => ModelPricing | null,
  ) {
    this.getSeen = sqlite.prepare(`SELECT ${CHANNELS.join(', ')} FROM usage_seen WHERE key = ?`)
    this.putSeen = sqlite.prepare(`
      INSERT INTO usage_seen (key, hour, ${CHANNELS.join(', ')}) VALUES (@key, @hour, ${CHANNELS.map((c) => `@${c}`).join(', ')})
      ON CONFLICT(key) DO UPDATE SET ${CHANNELS.map((c) => `${c} = MAX(${c}, excluded.${c})`).join(', ')}
    `)
    const measures = [...CHANNELS, 'requests', 'reported_cost_usd', 'computed_cost_usd', 'unpriced_tokens']
    const addSet = measures.map((m) => `${m} = ${m} + excluded.${m}`).join(', ') // i18n-ignore: SQL
    this.addHourly = sqlite.prepare(`
      INSERT INTO usage_hourly (hour, harness_id, model, project_key, source, role_key, agency_key, origin, ${measures.join(', ')})
      VALUES (@hour, @harness, @model, @projectKey, @source, @roleKey, @agencyKey, @origin, ${measures.map((m) => `@${m}`).join(', ')})
      ON CONFLICT DO UPDATE SET ${addSet}
    `)
    this.addSession = sqlite.prepare(`
      INSERT INTO usage_sessions (harness_id, session_id, model, project_key, source, cwd, first_ts, last_ts, ${measures.join(', ')})
      VALUES (@harness, @sessionId, @model, @projectKey, @source, @cwd, @ts, @ts, ${measures.map((m) => `@${m}`).join(', ')})
      ON CONFLICT DO UPDATE SET ${addSet},
        first_ts = MIN(first_ts, excluded.first_ts), last_ts = MAX(last_ts, excluded.last_ts)
    `)
  }

  /** Adds only what was not counted before: a call seen again (streamed
   *  partial, resumed copy) contributes the per-channel growth, if any. */
  ingest(harness: string, record: HarnessUsageRecord, attribution: Attribution): void {
    const hour = Math.floor(record.timestampMs / HOUR_MS) * HOUR_MS
    const incoming: Counts = {
      uncached_input: record.uncachedInput,
      cache_read: record.cacheRead,
      cache_write_5m: record.cacheWrite5m,
      cache_write_1h: record.cacheWrite1h,
      output: record.output,
      reasoning: record.reasoning,
    }
    let delta = incoming
    let firstSighting = true
    if (record.dedupeKey) {
      const prev = this.getSeen.get(record.dedupeKey) as Counts | undefined
      if (prev) {
        firstSighting = false
        delta = Object.fromEntries(CHANNELS.map((c) => [c, Math.max(0, incoming[c] - prev[c])])) as Counts
        if (CHANNELS.every((c) => delta[c] === 0)) return
      }
      this.putSeen.run({ key: record.dedupeKey, hour, ...incoming })
    }

    const pricing = this.price(record.model)
    const measures = {
      ...delta,
      requests: firstSighting ? 1 : 0,
      reported_cost_usd: firstSighting ? record.reportedCostUsd ?? 0 : 0,
      computed_cost_usd: pricing ? costOf(delta, pricing) : 0,
      unpriced_tokens: pricing ? 0 : processed(delta),
    }
    const keys = { harness, model: record.model, ...attribution }
    this.addHourly.run({ hour, origin: 'transcript', ...keys, ...measures })
    if (record.sessionId) {
      this.addSession.run({ ...keys, sessionId: record.sessionId, cwd: record.cwd, ts: record.timestampMs, ...measures })
    }
  }

  /** Recovers AgentKeeper history older than any surviving Claude transcript
   *  from the per-turn cost ledger. Idempotent: it only fills days before the
   *  oldest Claude hour already held, which the seeded rows then become. */
  seedFromLedger(cutoffMs: number): number {
    const oldest = (this.sqlite.prepare(
      "SELECT MIN(hour) AS h FROM usage_hourly WHERE harness_id = 'claude-code'",
    ).get() as { h: number | null }).h
    const rows = this.sqlite.prepare(`
      SELECT c.date, c.model, c.input_tokens AS input, c.output_tokens AS output,
             c.cache_read_tokens AS cacheRead, c.cache_creation_tokens AS cacheWrite, c.cost_usd AS cost,
             s.project_path AS projectPath, a.role_id AS roleId, s.agency_id AS agencyId
      FROM cost_entries c
      LEFT JOIN agents a ON a.local_id = substr(c.key, 1, instr(c.key, ':turn:') - 1)
      LEFT JOIN sessions s ON s.local_id = a.session_local_id
    `).all() as Array<{
      date: string; model: string; input: number; output: number; cacheRead: number; cacheWrite: number; cost: number
      projectPath: string | null; roleId: string | null; agencyId: string | null
    }>
    let seeded = 0
    for (const row of rows) {
      const [y, m, d] = row.date.split('-').map(Number)
      if (!y || !m || !d) continue
      const hour = new Date(y, m - 1, d).getTime()
      if (hour < cutoffMs || (oldest !== null && hour + 24 * HOUR_MS > oldest)) continue
      this.addHourly.run({
        hour,
        harness: 'claude-code',
        model: row.model,
        projectKey: row.projectPath ?? '',
        source: 'agentkeeper',
        roleKey: row.roleId ?? '',
        agencyKey: row.agencyId ?? '',
        origin: 'ledger',
        uncached_input: row.input,
        cache_read: row.cacheRead,
        cache_write_5m: row.cacheWrite,
        cache_write_1h: 0,
        output: row.output,
        reasoning: 0,
        requests: 1,
        reported_cost_usd: 0,
        computed_cost_usd: row.cost,
        unpriced_tokens: 0,
      })
      seeded++
    }
    return seeded
  }
}

export function pruneUsage(sqlite: Sqlite, cutoffMs: number): void {
  sqlite.prepare('DELETE FROM usage_hourly WHERE hour < ?').run(cutoffMs)
  sqlite.prepare('DELETE FROM usage_seen WHERE hour < ?').run(cutoffMs)
  sqlite.prepare('DELETE FROM usage_sessions WHERE last_ts < ?').run(cutoffMs)
}
