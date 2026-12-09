# Usage view (replaces Monitor)

Drop the Monitor grid entirely. Add a **Usage** page, reached from a sidebar
footer item directly above **Settings**, giving a cross-harness overview of
every model used — inside and outside AgentKeeper — with totals, per-model
breakdown, attribution, and plan limits.

## Decisions (2026-12-07)

- **Stats stays as is.** Re-assess overlap after Usage ships.
  - 2026-12-09: re-assessed — Stats removed. Its token/cost cards were an
    AgentKeeper-only subset of Usage; live session/agent counts duplicate the
    Sessions list; durations dropped. **Cost per task** moved into Usage,
    now computed from transcripts.
- **Read outside sessions.** Usage covers every transcript on disk for each
  harness, not only AgentKeeper runs.
- **Monitor is removed**, not relocated.
- **Usage only** for external sessions. Resuming terminal / Claude desktop
  conversations inside AgentKeeper is a separate future iteration (§10).
- **iOS after desktop**, needs its own design pass (§11).

## Follow-up decisions (2026-12-09)

- **Scan responsiveness:** run discovery, parsing, attribution, rollups,
  ledger backfill, and pruning in an Electron utility process. Commit bounded
  batches so large files do not hold long write locks. Watch transcript roots
  with chokidar (the same watcher library as `main/watcher.ts`), coalesce changes,
  and queue another scan if writes arrive during a scan. Keep a five-minute
  fallback scan and trigger scans after AgentKeeper turns. Stream progress and
  refresh partial results while scanning; stop watchers and the process on quit.
- **Accurate cost wording:** historical transcripts do not reliably record the
  billing type. Use “Estimated cost / API value” for combined history and explain
  both meanings: estimated spend for API-key sessions, API-equivalent value for
  subscription sessions, not an additional subscription charge. Use reported
  costs when available and published API rates otherwise; neither is a bill.
  Do not infer historical billing from the current login. Show known plan
  context in the limits strip. Unpriced usage remains explicit.
- **No user-managed prices:** use published pricing and reported costs; model
  price editing is removed from scope.
- **External transcript viewer deferred:** keep session attribution and the
  copied resume command. Opening external transcripts in AgentKeeper belongs
  to a later external-session browsing iteration (§10).
- **Historical limits deferred:** persist the latest limits in `app_state` for
  the current strip and ring. Daily maxima and a dedicated history table wait
  until a historical limits UI is designed.

## 1. Reference survey

### Claude Code (closed source; behaviour from `CHANGELOG.md`)

- Four surfaces: `/usage` (plan limits first for subscribers, then session
  cost), `/cost` (cost first), `/stats` (history: active days, per-model,
  date range), `/context` (context-window grid).
- Limits: bars + "Resets at 3:10 PM"; windows "5-hour limit", "Weekly",
  per-model weekly, usage credits / spend limits. Explains *why* when limits
  are unavailable (API key, Bedrock/Vertex, setup token).
- SDK exposure (0.3.214):
  - control request `get_usage` → `SDKControlGetUsageResponse`
    (experimental): `session.{total_cost_usd, model_usage}`,
    `subscription_type`, `rate_limits_available`,
    `rate_limits.{five_hour, seven_day, seven_day_opus, seven_day_sonnet,
    model_scoped[], extra_usage}` with `utilization` 0–100 + `resets_at`.
  - streamed `rate_limit_event` (`SDKRateLimitInfo`: `status`,
    `rateLimitType`, `utilization`, `resetsAt`, overage fields).
  - `result.modelUsage: Record<model, ModelUsage>` — real per-model split.

### Codex (`openai/codex`, Rust TUI)

- `/status` card: "Token usage", "Context window" (% left), rate-limit rows
  "5h limit", "Weekly limit", "Monthly credit limit" as
  "NN% left (resets HH:MM)".
- Data: `TokenCountEvent { info: TokenUsageInfo, rate_limits:
  RateLimitSnapshot }`; snapshot = `primary`/`secondary` windows
  (`used_percent`, `window_minutes`, `resets_at`), `credits`, `plan_type`.
- `TokenUsage.input_tokens` **includes cached** (OpenAI semantics).
- `codex exec --json` emits `turn.completed { usage }`, no rate limits;
  limits live in rollout files `~/.codex/sessions/**/*.jsonl`
  (`token_count` events).

### T3 Code (`pingdotgg/t3code`) — closest analogue

- Usage page as a route modal: metric **Cost / Tokens / Limits**, window
  **24h / 7d / 30d / 90d**, environment + provider filters, refresh.
- Overview total + provider share bar, "API estimate" tag, unpriced notice;
  stacked provider chart with accessible table fallback; Totals (processed,
  cached, uncached, cache savings) + by-type share bars; Breakdown table
  *Model | Day*; model dialog (cache hit, $/1M, cost by type/speed, set
  price).
- Limits bars show **% left plus a pace marker** ("where even spending
  would be") and reset time.
- Data: scans provider transcripts with a scan cache; dedupes Claude by
  `message.id:requestId` keeping per-channel max; LiteLLM prices + user
  overrides.

## 2. UI critique

### Claude Code
- **Fragmented**: four commands for one question ("how much am I using?").
  `/usage` vs `/cost` show the same data in different orders.
- **No history-to-limit link**: limits are a snapshot; history lives in
  `/stats`; nothing says *what* consumed the 5-hour window.
- **No pace**: "42% used" without "42% of the time elapsed" is not
  actionable.
- **Dollar figure for subscribers** is a hypothetical with no framing.
- Single harness; no project/agent attribution. Terminal limits — no hover
  or drill-down.

### Codex
- **Snapshot only**: no history, no per-model breakdown, no cost.
- **Staleness**: limits update only when a `token_count` event arrives,
  i.e. after a turn; no "as of" signal.
- **"% left"** inverts Claude's "% used" — mixing both in one app confuses.
- Labels derived from generic primary/secondary windows.

### T3 Code
- **Control overload**: metric × window × environment × provider ×
  breakdown toggle × price overrides on one header.
- **Category error**: Limits is a "metric" beside Cost/Tokens, but limits
  aren't windowed — the period selector goes dead on that tab, and you
  can't see limits and history together.
- **Provider-level chart, model-level table**: colour and grouping don't
  carry between them; no harness → model hierarchy.
- **Cost headline for subscribers** is still the hero number; no comparison
  to what the plan actually costs.
- **No attribution** beyond environment: can't answer "which project/agent
  burned this?".
- Fixed windows, no period-over-period comparison, no drill-through to the
  sessions behind a number.
- Modal, not a first-class page; pace marker is good but explained only in
  tooltip copy.

## 3. What we take, what we improve

| Take | From |
|---|---|
| Single page, cost/tokens toggle, fixed windows, cache-aware totals, by-type share bars, accessible table fallback, model detail | T3 |
| Pace marker on limit bars, transcript scan + dedupe, LiteLLM pricing, unpriced honesty | T3 |
| Clock-time resets, "why unavailable" text, named windows | Claude Code |
| Compact glanceable status (status card / line) | Codex, Claude Code |

| Improve | How |
|---|---|
| Limits vs history split | **Limits strip always on top**, independent of the window selector. History below. Both visible at once. |
| Pace | Every limit bar: % **used** (one convention app-wide), pace tick, and projection: "On pace · ~38% at reset" or "Over pace · limit ~4:20 PM". Colour only when over pace or ≥80%. |
| Freshness | "Updated 2m ago" per harness; refresh re-queries `get_usage`; stale (>15 min) dims bar. |
| Hierarchy & colour | Table grouped **Harness → Model** (expandable), sortable, sticky Total row. One model colour across chart, share bar, table. ≤6 series in chart, rest "Other". |
| Attribution | "Group by" control: **Model · Harness · Project · Source** (AgentKeeper vs external), plus **Role / Agency** for AgentKeeper sessions — unique to us. |
| Cost framing | “Estimated cost / API value” with visible API-key vs subscription explanation; historical billing type is unknown. Plan context stays in the limits strip. Unpriced shown as “—” with footnote, never `$0`. |
| Comparison | KPI tiles show delta vs previous equal period ("+18% vs prior 7d"). |
| Drill-through | Row → popover (cache hit, $/1M, by-type split, top projects) → "View sessions" lists sessions using that model; click opens session (AgentKeeper); external sessions offer a copied resume command. External transcript viewer deferred (§10). |
| Fewer controls | Header: range, Cost/Tokens toggle, Group by, Scope. Prices come from published rates and reported costs; no manual price controls. |
| Glanceable | Sidebar Usage item carries a tiny ring of the tightest limit (worst `used%` across harnesses); tooltip lists all windows. Warning dot when over pace. |
| Loading | Section skeletons; partial results stream in while external transcripts scan, with "Scanning 1,204 files…" progress; never block the page. |
| Accessibility | Bars/rings have text equivalents; chart has table fallback; keyboard-navigable table; colour never sole signal. |

## 4. Page layout (`views/UsageView.vue`)

```
┌ Usage           [24h|7d|30d|90d]  [Cost|Tokens]  Group by [Model ▾]  [Scope ▾]  [↻] ┐
├ LIMITS (always now, not windowed) ─────────────────────────────────────────────┤
│ Claude Code · Max · updated 1m ago                                             │
│   5-hour   ████████░░░░│░░░  52% used · resets 3:10 PM · over pace            │
│   Weekly   ███░░░░░│░░░░░░░  21% used · resets Mon 9:00 AM · on pace          │
│   Opus wk  █████░░░│░░░░░░░  33% used · …                                    │
│ Codex · Plus · updated 12m ago                                                  │
│   5h       ██░░░░│░░░░░░░░░  14% used · resets 4:45 PM                         │
│ OpenCode · Limits unavailable (API key auth)                                    │
├ KPI tiles ─────────────────────────────────────────────────────────────────────┤
│ $412 API value (+18%) │ 38.2M tokens (+9%) │ 91% cache hit │ 6 models · 3 harnesses │
├ Over time — stacked by current Group-by, hourly (24h) / daily ─────────────────┤
├ Share bar by group  +  by-type bar (input · cache read · cache write · output) ─┤
├ Breakdown table ───────────────────────────────────────────────────────────────┤
│ ▾ Claude Code          $305.30  25.1M  74%                                     │
│     claude-opus-…       $301.20  22.1M  73%  cache 91%  [AK 80% · ext 20%]     │
│     claude-haiku-…        $4.10   3.0M   1%  cache 88%                         │
│ ▸ Codex                 $98.00  12.0M  24%                                     │
│ ▸ OpenCode              —        1.1M   2%  unpriced                           │
│   Total                $412.18  38.2M 100%                                     │
└────────────────────────────────────────────────────────────────────────────────┘
```

## 5. Data architecture

### Source of truth: harness transcripts

AgentKeeper's own Claude and Codex runs already write the same on-disk
transcripts as terminal runs (`~/.claude/projects/**/*.jsonl`,
`~/.codex/sessions/**/*.jsonl`). So **one transcript scan covers inside and
outside sessions** with no double counting; the AgentKeeper DB only adds
*attribution* (project, role, agency, plan) by joining on the harness
session id we already store.

- Per-adapter usage reader (harness = source of truth, see
  `harness/*`): extend `HarnessAdapter` in `packages/core` with optional
  `readUsage(since): AsyncIterable<UsageRecord>` and
  `readLimits(): Promise<LimitSnapshot | null>`. Adapters without it
  contribute only ledger rows.
  - `claude-code`: parse `type: "assistant"` lines → `message.usage`,
    `message.model`, `costUSD`; skip `<synthetic>`; dedupe by
    `message.id:requestId` keeping per-channel max (streamed partials);
    count `usage.iterations[]` advisor calls as their own model.
  - `codex`: `token_count` events → `TokenUsage` deltas; uncached =
    `input_tokens - cached_input_tokens`; limits from the latest event's
    `rate_limits`.
  - `opencode` / ACP: whatever their session stores expose; else ledger.
- `UsageRecord { harness, model, sessionId, cwd, ts, uncachedInput,
  cacheRead, cacheWrite, cacheWrite1h, output, reasoning, reportedCostUsd,
  speed, dedupeKey }`.

### Storage — see §9 Retention for tables and lifetimes

- `cost_entries` stays for Stats/session cost (Stats untouched); fix its
  model attribution via `result.modelUsage` as a separate small fix.

### Scanning

- Scans run in an Electron `utilityProcess`, including parsing and database
  writes, with progress events to the renderer and bounded transaction batches.
  Chokidar watches roots with coalesced rescans, including a follow-up for
  writes during an active scan; `turnUsage` also schedules a scan. A five-minute
  periodic scan catches missed filesystem events.
- Attribution join: transcript `sessionId` → `agents`/`sessions` row →
  `project_path`, role, agency. Unmatched = Source "external"; project
  inferred from transcript `cwd` against the project registry.

### Limits

- Claude: `rate_limit_event` from live sessions → upsert snapshot + push
  `usage:limitsChanged`. Page open / refresh / every 5 min while visible:
  `get_usage` on a live query, else a short-lived probe query. Guard the
  experimental shape with zod; degrade to "unavailable".
- Codex: latest `token_count.rate_limits` from newest rollout; label by
  `window_minutes` (300 → "5-hour", 10080 → "Weekly").
- Pace: `elapsed = 1 - (resets_at - now)/window`; over pace when
  `used% > elapsed%`; projection = `used% / elapsed%` at reset (only once
  elapsed ≥ 10% to avoid noise).

### Pricing

- `pricing.ts`: keep LiteLLM entries for all models any adapter reports
  (`getSupportedModels()` + models seen in transcripts), not just
  `claude-*`. Prefer `reportedCostUsd`; else compute; else unpriced.
- Pricing is automatic; no user-managed model price controls.

### IPC (four-file path)

- `usage.getSummary({ rangeDays, groupBy, projectPath|null })` →
  `{ window, previousWindow totals, kpis, byType, groups[] (with children),
  series[] }`, aggregated in SQL.
- `usage.getLimits({ refresh })` → per-harness
  `{ available, reason?, plan?, updatedAt, windows[] }`.
- `usage.getModelDetail({ model, harness, range })` → by-type, top
  projects, session list.
- Push: `usage:limitsChanged`, `usage:scanProgress`, `usage:updated`.
- Renderer: `queryKeys.usage.*`, composables `useUsageSummary`,
  `useUsageLimits`, `useUsageScan`.

## 6. Navigation changes

- `Sidebar.vue`: remove `monitor` from `coreItems`; add Usage item to
  `SidebarFooter` **above Settings** with the limit ring badge.
- Router: `/usage` → `UsageView.vue`; delete `/monitor` route and
  `MonitorView.vue`. Add `/monitor → /usage` redirect only if a persisted
  last-route could hold it (check layout store).
- Remove "View in monitor" (`LiveSessionView.vue:719-723`), Monitor button
  (`SessionsWelcome.vue:54-56`); update `ThemePreview.vue` label,
  `ModelLabel.vue` / `stores/sessions.ts` comments; drop `'monitor'` scope
  key.

## 7. Slices

1. ✅ **Nav swap** — Monitor removed; Usage footer item above Settings.
2. ✅ **Transcript usage pipeline** — Claude + Codex readers, migration 006,
   incremental scanner, attribution, pricing beyond `claude-*`.
3. ✅ **History UI** — KPI tiles with deltas, stacked chart + table view,
   share bars, grouped breakdown table, Group by + Scope.
4. ✅ **Retention** — Settings → Data & Reset → Usage history; confirm on
   lower, 7-day grace, full re-read on raise.
5. ✅ **Limits** — Claude via SDK usage control request (no message sent) +
   live `rate_limit_event`; Codex from rollout `rate_limits`; limits strip
   with pace tick and projection; sidebar ring.
6. ✅ **Drill-through** — model detail sheet (cost by type, $/1M, cache hit,
   top projects, sessions; open AgentKeeper sessions, copy resume command
   for outside ones). Outside worktrees fold into their repository.

7. ✅ **Stats removed** — Cost per task moved into Usage; Stats view,
   performance and daily-cost IPC, and the session store's daily roll-up deleted.

8. ✅ **Grok + Cursor follow-up** — Grok usage from `updates.jsonl`
   `turn_completed` entries (per-model tokens, cost in 10^10 ticks/USD);
   Grok limits card explains limits are only served by Grok's background
   service (shell-route CLI refuses `grok usage`); real sign-in status for
   Grok (`~/.grok/auth.json`) and Cursor (`cursor-agent status`); limits cards
   offer Sign in when signed out.

9. ✅ **Scan responsiveness and cost wording** — background utility-process
   scans, bounded writes, filesystem and turn-triggered updates, partial results;
   mixed-history cost explanation distinguishes estimated API spend from
   subscription API value without guessing historical authentication.

Deferred: external transcript viewer; historical limits (daily maxima and a
history table); OpenCode
usage reader (SQLite store); Cursor usage and limits (only via Cursor's
account API — needs a decision on sending its token).

## 8. Open questions

- None open for this slice set; see §10 and §11 for follow-on iterations.

## 9. Data retention

### Why we must persist

Transcripts are a **feed, not storage**. Claude Code deletes transcripts
older than `cleanupPeriodDays` (default 30): on the dev machine
`~/.claude/projects` holds 537 files, 2 older than 30 days. Codex keeps
rollouts longer today, but we control neither.

### Reference: T3 Code

No DB. Per-file cache of parsed records (`usage-scan-cache-v18.json`) that
survives transcript deletion. Setting `usageHistoryRetentionDays`
(int or `"unlimited"`, default **92**). Every scan prunes cached files whose
mtime is before the cutoff — **immediately and permanently**. Lowering the
setting then raising it only recovers what is still on disk.

### What existed before

- `cost_entries` — one row per AgentKeeper turn since 2026-09-04; feeds the
  Stats 30-day sparkline. Not touched by Usage retention.
- `legacy:<date>` rows from the old dashboard's localStorage (dev DB: 0);
  import path in `stores/sessions.ts:292-316` is effectively dead.

### Tables

| Table | Grain | Pruned by retention |
|---|---|---|
| `usage_scan_files` | path → inode, size, mtime, byte offset | No — removed when file disappears |
| `usage_seen` | `hash(message.id:requestId)` / Codex turn key → counted channels, hour | Yes |
| `usage_hourly` | `hour_utc, harness, model, project_key, source, role_key, agency_key` → measures | Yes |
| `usage_sessions` | `harness, session_id, model` → totals, first/last ts, project_key, source, cwd | Yes (by last ts) |
| `app_state` (`usage.limits`) | latest limits per harness; historical limits deferred | No |

Measures: `uncached_input, cache_read, cache_write_5m, cache_write_1h,
output, reasoning, requests, reported_cost_usd, computed_cost_usd,
unpriced_tokens`. Daily/weekly series are computed from `usage_hourly` at
read time in the current timezone — no stored daily table.

### Retention setting

Settings → Usage → **Keep usage history**: 30 days · 90 days (default) ·
1 year · Forever. Range buttons on the Usage page only offer ranges the
setting covers; period deltas show only when the prior period is in range.

### Changing the setting — no silent loss

- **Raising** (30 → 365): nothing deleted. Triggers a backfill (below) to
  recover what is still recoverable. UI states the earliest date actually
  held: "History from Oct 8 (requested 1 year)."
- **Lowering** (90 → 30): confirmation dialog naming the date range and
  that it is permanent for data whose transcripts are gone
  ("Usage from Sep 8 – Nov 7 will be deleted. Claude transcripts for that
  period no longer exist, so it can't be rebuilt.").
  - On confirm, data beyond the new horizon is **hidden immediately** and
    **deleted after a 7-day grace period** (`pending_prune_after` stored in
    settings). Raising again within the grace period cancels the prune —
    nothing lost.
- Prune job (startup + every 24h) deletes rows older than
  `max(retention cutoff, any pending grace cutoff)`.
- Storage is negligible at any setting (≤ ~20 MB/90 days, dominated by
  `usage_seen`), so lowering is mainly a privacy choice; the dialog says so.

### Backfill (first run and on raise)

1. Rescan transcripts still on disk within the horizon (Claude ≤ ~30 days,
   Codex all); `usage_seen` dedupe makes it idempotent.
2. For hours older than the oldest available transcript, seed from
   `cost_entries` (source `agentkeeper`, `origin = 'ledger'`, model as
   recorded). `cost_entries` is independent of Usage retention, so
   AgentKeeper-run history is always rebuildable; external history is not.
3. UI footnote when a range includes ledger-only data:
   "Before <date>: AgentKeeper sessions only."

### Roll-up mechanics

- Each record upserts `usage_hourly`, `usage_sessions`, `usage_seen` in one
  transaction.
- Streaming partials add `max(new) - counted` per channel (tracked in
  `usage_seen`); rereads never double count.
- Deleted file → drop cursor, keep rows. Truncated / inode changed → rescan
  from 0; `usage_seen` absorbs repeats.
- Cost frozen at ingest; unpriced rows backfilled when a price appears.

### Cleanup to schedule

- Remove the localStorage legacy-import path in `stores/sessions.ts`.

## 10. Future iteration — continue external conversations

The external transcript viewer and in-app continuation are deferred.
`usage_sessions` (harness, session_id, cwd, first/last
ts) is the index that iteration would build on: list external Claude/Codex
sessions, open transcript read-only via existing transcript readers, then
resume through the harness's `resume` option in the session's cwd.

## 11. iOS — after desktop, needs design pass

Not designed yet. Questions to settle then:

- What belongs on a phone: limits strip + today's total likely; full
  breakdown table likely not.
- Push / local notifications when a limit crosses 80% or goes over pace.
- Home-screen widget for the tightest limit (T3 has one:
  `widgets/subscriptionUsageSnapshot.ts`).
- Transport: new `mobile-server.ts` endpoints over `usage.getSummary` /
  `usage.getLimits`; payload trimmed for mobile; cached for offline.
- Freshness when the desktop is asleep — show "as of" from last sync.
