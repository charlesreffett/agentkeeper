# Bounded SQLite Migration Checkpoints

Replace the unbounded desktop migration chain with a checkpointed migration
system. New installations create the current schema directly. Existing
installations retain a tested upgrade path through a bounded number of schema
epochs, with backups, validation, resumable file replacement, and an explicit
support floor.

This document defines the implementation and support policy. It does not
authorize deleting released compatibility paths until their replacement bridge
and fixtures are in place.

---

## Implementation status

Phases 1 through 6 are implemented in the repository, together with tooling
that enforces the process for every schema change.

| Responsibility | Location |
| --- | --- |
| Constants, current-schema bootstrap | `db/core-migrations/current-schema.ts` |
| Schema fingerprint | `db/core-migrations/fingerprint.ts` |
| Inspection, routing, active runner, typed errors | `db/core-migrations/runner.ts` |
| Active registry (empty until revision 9) | `db/core-migrations/registry.ts` |
| Epoch-0 manifest and compatibility module | `db/core-migrations/legacy-epoch-0-manifest.ts`, `legacy-epoch-0.ts` |
| Rebuild engine and recoverable swap | `db/epoch-upgrades/rebuild.ts`, `swap-journal.ts` |
| Startup recovery guidance | `db/startup-errors.ts` |
| Packaged bridges and startup bridge routing | `db/epoch-upgrades/registry.ts`, `db/index.ts` |
| Released historical fixtures | `db/fixtures/` (indexed by `fixtures/index.json`) |
| Migration and bridge lockfile | `db/migrations.lock.json` |
| Policy and release-history checks | `db/policy.test.ts`, `scripts/db/check.mjs` |
| Scaffolding and fixture tooling | `scripts/db/` (`pnpm db:*`) |
| Working guide | `docs/database-migrations.md` |
| Checkpoint checklist | `docs/releasing.md` |

Two refinements came out of building the tooling:

- Each bridge carries a frozen copy of its target checkpoint schema, because
  with two packaged bridges the older bridge must produce the newer bridge's
  input rather than the current schema.
- The epoch-0 module always stamps epoch 1 revision 8 and is verified against
  the schema its own frozen migrations produce, so it stays correct after
  later checkpoints. Startup runs it before crossing bridges.

The tooling was rehearsed end to end in an isolated clone: adding revision 9,
shipping it under a tag, tampering with it after release, and cutting epoch 2
with a working bridge. Every skipped step failed `pnpm db:check` with a message
naming it.

Remaining work outside the repository: make the CI `Database migrations` job a
required check, and designate and retain the first bridge release when the
support floor first moves.

---

## Decisions

- Treat the schema produced by core migrations `001` through `008` as
  **epoch 1, revision 8**.
- Empty databases never replay historical migrations. They execute one
  complete current-schema bootstrap and are stamped at the current epoch and
  revision.
- Released migrations remain immutable, but completed migrations may be
  consolidated into one epoch compatibility module after a checkpoint.
- Keep at most **25 active incremental migrations** after the latest
  checkpoint. Create a new checkpoint earlier for a major schema redesign or
  expensive table rewrite.
- Ship compatibility for the **two previous epochs**. A database older than
  that support floor is left untouched and directed to a downloadable bridge
  release.
- Epoch bridges upgrade to the next checkpoint. A user may cross at most two
  bridges plus the active migration window in one launch.
- Use in-place incremental migrations inside the current epoch. Prefer a
  create-copy-validate-swap rebuild at epoch boundaries.
- Keep the existing pre-migration backup behavior. An epoch rebuild additionally
  keeps its original database until the replacement is validated and published.
- Never infer that a database is current solely from `CREATE TABLE IF NOT
  EXISTS`. Schema convergence by inspection is reserved for disposable or
  append-only derived stores, not AgentKeeper's authoritative database.

These choices intentionally reject unlimited direct upgrade support. Supporting
every historical database forever requires retaining equivalent compatibility
logic forever, even if it is moved out of individual migration files.

---

## Goals

1. Bound the shipped and maintained migration surface.
2. Make fresh database creation independent of migration history.
3. Let users skip ordinary desktop releases without replaying the application's
   complete migration history.
4. Preserve all supported user data across an epoch transition.
5. Make interruption recoverable without guessing which database file is
   authoritative.
6. Detect newer, corrupted, divergent, or unsupported databases before writing
   to them.
7. Keep migration behavior testable from real historical database fixtures.

## Non-goals

- Downgrade migrations.
- Editing a database created by a newer AgentKeeper build.
- Unlimited direct upgrades from every release ever shipped.
- Replacing Drizzle as the application query layer.
- Moving authoritative application state from SQLite to JSON files.
- Applying the epoch mechanism to plugin-owned databases or external harness
  databases.

---

## Pre-checkpoint state

The desktop database currently has three related representations:

- `apps/desktop/src/main/db/schema.ts` defines the Drizzle query schema.
- `apps/desktop/src/main/db/core-migrations/001_current_schema.ts` creates the
  historical baseline.
- Migrations `002` through `008` transform that baseline into the actual current
  schema.

`001_current_schema.ts` is therefore no longer a current-schema bootstrap. A
fresh installation runs `001` and every later migration. The runner also
requires every row in `app_migrations` to have a corresponding registered
migration with the original name and checksum. Removing an old migration is
treated as database incompatibility.

`initDb()` already provides useful foundations:

- WAL mode, foreign keys, and a busy timeout are enabled before migration.
- Existing databases are backed up before pending migrations.
- The five newest pre-migration backups are retained.
- Pre-release databases without `app_migrations` are adopted only after schema
  verification.
- The final schema and foreign keys are verified before the database is made
  available to the rest of the application.

The checkpoint design preserves these protections while separating current
schema creation from historical upgrades.

---

## Target file layout

```text
apps/desktop/src/main/db/
  index.ts
  schema.ts

  schema-state/
    metadata.ts
    current-schema.ts
    fingerprint.ts
    verify.ts

  migrations/
    Migration.ts
    runner.ts
    registry.ts
    009_<next-change>.ts
    ...

  legacy-migrations/
    epoch-0-to-1.ts
    epoch-0-manifest.ts

  epoch-upgrades/
    rebuild.ts
    swap-journal.ts
    registry.ts
    # Added when epoch 2 is cut:
    # epoch-1-to-2.ts
```

The directory names may be shortened during implementation, but the following
responsibilities must remain separate:

- current schema bootstrap;
- active incremental migrations;
- historical ledger validation;
- epoch transformation;
- file replacement and interruption recovery.

---

## Schema metadata

Add one singleton metadata table:

```sql
CREATE TABLE app_schema (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  epoch INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  app_version TEXT
);
```

Definitions:

- `epoch` identifies the checkpoint schema family.
- `revision` is the globally increasing core schema revision. It begins at the
  existing migration ID and does not reset at an epoch boundary.
- `app_version` is diagnostic information, not migration ordering.
- The absence of `app_schema` identifies a legacy epoch-0 database.

Continue using `app_migrations` as the detailed journal for incremental
migrations. Change its interpretation:

- rows newer than the current epoch baseline are validated against the active
  migration registry;
- rows at or below the stamped checkpoint are historical diagnostics and do
  not require executable migration modules;
- a legacy database without `app_schema` is validated against its compact
  legacy manifest before it is stamped;
- a recorded revision above the build's revision is a newer database and must
  fail without mutation.

Do not silently rewrite or discard the old ledger during the first rollout.
Keeping it makes field diagnosis possible and avoids unnecessary mutation.

---

## Startup routing

Refactor `initDb()` into an inspection phase and a mutation phase. Inspection
must happen before Drizzle is exposed and before background database users can
start.

```text
open database exclusively for startup
  |
  +-- interrupted epoch swap marker exists
  |     recover or roll back the file swap, then restart inspection
  |
  +-- no application tables
  |     create current schema directly
  |     insert app_schema(current epoch, current revision)
  |     verify and open normally
  |
  +-- app_schema is absent
  |     back up
  |     run supported legacy epoch upgrader
  |     insert app_schema(epoch 1, revision 8)
  |     verify and open normally
  |
  +-- database epoch is supported but older
  |     back up
  |     run each required epoch bridge
  |     reopen and inspect after each bridge
  |
  +-- database epoch is current
  |     validate active history
  |     run pending active migrations
  |     update app_schema revision after each successful migration
  |     verify and open normally
  |
  +-- epoch/revision is newer or older than support floor
        leave untouched and return a typed compatibility error
```

The router must distinguish:

- an empty SQLite file;
- a pre-release database with application tables but no core ledger;
- a legacy database with `app_migrations` but no `app_schema`;
- a current epoch database;
- a supported previous epoch;
- a newer database;
- an unsupported old database;
- a damaged or partially swapped database.

Create typed errors for the last four cases so the main process can show a
specific recovery message rather than a generic initialization failure.

---

## Current-schema bootstrap

Create `schema-state/current-schema.ts` containing the complete schema for the
latest checkpoint. It must include all application-owned tables, indexes,
foreign keys, defaults, `WITHOUT ROWID` declarations, triggers, and raw-SQL
usage tables, including objects not represented in `schema.ts`.

The bootstrap runs in one transaction:

1. Create all current objects.
2. Create `app_schema` and `app_migrations`.
3. Materialize journal rows for active revisions already included in the
   snapshot, without executing their transformations.
4. Stamp the current epoch and revision.
5. Run `foreign_key_check` and the current schema verifier.
6. Commit.

The bootstrap is used only for an empty database. It must not be applied over
an existing schema with `IF NOT EXISTS` as a substitute for migration.

### Preventing schema drift

Add a schema fingerprint test that creates two in-memory databases:

1. one through `createCurrentSchema()`;
2. one through the historical epoch-0 upgrade path.

Compare normalized information from:

- `sqlite_schema` for tables, indexes, and triggers;
- `PRAGMA table_info` / `table_xinfo`;
- `PRAGMA foreign_key_list`;
- index columns and uniqueness;
- table SQL where SQLite behavior depends on clauses such as `WITHOUT ROWID`.

Both databases must have the same application schema after excluding migration
journal contents and SQLite-generated names. Keep `verifyCurrentSchema()` as a
fast startup assertion, but do not treat its required-column subset as a full
schema equivalence test.

Whenever an active migration is added, update the current-schema bootstrap in
the same change. CI must fail if the two representations diverge.

---

## Epoch-0 compatibility consolidation

Consolidate migrations `001` through `008` without changing their behavior.

### Compact manifest

`legacy-migrations/epoch-0-manifest.ts` records only immutable metadata:

```ts
interface LegacyMigrationDescriptor {
  id: number
  name: string
  revision: number
  checksum: string
}
```

Populate it from the current migration objects before moving code. Add a test
that locks the expected IDs, names, and checksums.

### Consolidated upgrader

`legacy-migrations/epoch-0-to-1.ts` contains the executable behavior currently
spread across `001` through `008`. It accepts the inspected legacy state and:

1. validates every recorded legacy row against the compact manifest;
2. rejects gaps, duplicate IDs, changed names, or changed checksums;
3. runs only the missing legacy transformations in their original order;
4. records each completed transformation using its original ID, name, and
   checksum;
5. runs foreign-key validation after each transaction;
6. verifies the epoch-1 schema;
7. stamps `app_schema(epoch=1, revision=8)`.

Preserve manual-transaction behavior for migrations that disable foreign keys
or rebuild tables. Do not wrap the entire legacy upgrade in one transaction.
A restart must resume from the last recorded migration.

After fixture tests pass, remove the eight individual migration source files
from the active registry. Their implementation now has one compatibility
module and one small manifest rather than eight permanent files.

### Pre-release databases without core history

Retain the current adoption behavior:

- if the actual schema verifies as epoch 1, stamp revision 8 without replaying
  the legacy transformations;
- if it does not verify, fail with the first missing or incompatible schema
  object and keep the backup;
- never stamp based only on the presence of a familiar table.

---

## Active incremental migrations

After the epoch-1 checkpoint, the active registry begins with revision 9.

Active migrations retain the current desirable rules:

- positive, strictly increasing IDs;
- unique names;
- immutable checksum inputs after release;
- one transaction per migration unless explicitly manual;
- foreign-key checks before recording success;
- final schema verification;
- application version and duration recorded for diagnosis.

For each successful active migration, update `app_schema.revision` in the same
transaction as its `app_migrations` insert. Startup must reject disagreement
where metadata is ahead of the journal. If the journal is ahead because an old
build committed before metadata existed, use an explicit, tested reconciliation
case rather than a general "take the maximum" rule.

Development-only migration reruns may continue to use the exposed IPC command,
but they must pass through the same metadata validation as startup.

---

## Cutting a future checkpoint

Create epoch 2 when active migrations reach 25, or earlier if a schema redesign
makes a rebuild safer than incremental alteration.

The checkpoint change must:

1. update `current-schema.ts` to the new complete schema;
2. set the current epoch and baseline revision constants;
3. replace completed active migration files with
   `epoch-upgrades/epoch-1-to-2.ts`;
4. reset the active registry to migrations after the new baseline;
5. add historical fixtures from the beginning and middle of epoch 1;
6. update the oldest supported epoch constant;
7. publish or retain the designated bridge release before dropping an epoch
   from the application.

An epoch bridge is immutable after release. Changes to repair a released bridge
must be implemented as a new preflight repair or later migration, with fixtures
for the damaged state; do not silently edit the bridge used to interpret old
databases.

---

## Epoch rebuild engine

Future epoch bridges should normally rebuild into a new database instead of
replaying every historical `ALTER TABLE`.

### Rebuild sequence

1. Inspect and validate the source epoch before writing anything.
2. Create a uniquely named target database in the same directory.
3. Apply the current checkpoint schema directly to the target.
4. Copy and transform user data through an epoch-specific adapter.
5. Preserve primary keys, timestamps, nullable semantics, ordering, and
   externally referenced identifiers.
6. Recompute derived data only when the plan explicitly identifies it as
   disposable.
7. Validate the target.
8. Close all source and target connections.
9. Publish the target through the recoverable swap protocol.
10. Reopen the published database and repeat cheap validation before exposing
    Drizzle.

### Adapter contract

```ts
interface EpochUpgrade {
  fromEpoch: number
  toEpoch: number
  minimumRevision: number
  inspect(source: Database): SourceDescription
  copy(source: Database, target: Database, description: SourceDescription): void
  validate(source: Database, target: Database): void
}
```

The adapter may inspect columns and tables to handle revisions within its
source epoch, but supported shapes must be explicit and fixture-tested. Schema
inspection must never turn an unknown shape into a guessed migration.

Examples of semantic transformations that belong in adapters include:

- converting legacy `projects.repo` slugs into provider-neutral `remotes`;
- normalizing plugin permission grants;
- backfilling plan/session join rows;
- retaining or intentionally rebuilding usage indexes and scan cursors.

### Target validation

Before publication, require:

- `PRAGMA integrity_check` returns `ok`;
- `PRAGMA foreign_key_check` returns no rows;
- the full schema fingerprint matches the target checkpoint;
- source and target counts match for each preserved entity;
- important relationship and uniqueness invariants pass;
- a bounded sample or aggregate digest matches for transformed tables;
- `app_schema` contains the target epoch/revision;
- no temporary migration tables or unexpected legacy tables remain.

An adapter can declare a table disposable only in code and in the checkpoint
plan. Do not infer disposability from an empty target table.

---

## Recoverable file swap

SQLite file replacement must account for WAL sidecars, application crashes, and
Windows rename behavior. Implement a small startup-recoverable swap journal
rather than assuming two filesystem renames are atomic as a group.

Store the marker beside the database, for example:

```json
{
  "version": 1,
  "source": "agentkeeper.db",
  "target": "agentkeeper.db.migrating-<id>",
  "rollback": "agentkeeper.db.pre-epoch-<id>",
  "phase": "prepared"
}
```

Protocol:

1. Checkpoint the source WAL and close every database connection and worker.
2. Close and fsync the validated target.
3. Write and fsync the `prepared` marker.
4. Rename the source database to the rollback path; update the marker to
   `source-moved`.
5. Rename the target to `agentkeeper.db`; update the marker to `published`.
6. Reopen and validate the published database.
7. Remove the marker only after successful validation.
8. Retain the rollback database under the existing backup retention policy.

On startup, recovery uses the marker plus the existence and validity of the
three named files to finish publication or restore the source. It must not pick
the newest file by modification time. Unexpected combinations fail with paths
and recovery guidance while preserving every file.

Do not delete `-wal` or `-shm` files until the owning database has been
checkpointed and closed. Tests must cover sidecars left by an interrupted
process.

---

## Compatibility and support policy

Expose constants in one module:

```ts
CURRENT_EPOCH = 1
CURRENT_REVISION = 8
OLDEST_SUPPORTED_EPOCH = 0
MAX_ACTIVE_MIGRATIONS = 25
SUPPORTED_PREVIOUS_EPOCHS = 2
```

At future checkpoints, the packaged application contains:

```text
one current-schema bootstrap
+ migrations since the current checkpoint (maximum 25)
+ at most two previous epoch bridges
+ compact manifests needed by those bridges
```

When a database is older than the embedded support floor:

- do not modify it;
- show its detected epoch/revision and the application's supported range;
- link or instruct the user to install the designated bridge release;
- retain bridge release artifacts and their checksums in the release channel;
- allow the bridge release to upgrade only to a checkpoint understood by the
  latest release, after which the user can update normally.

Document this policy in the desktop release process. A checkpoint is not
complete until its bridge artifact and upgrade instructions are available.

---

## Tests

### Unit tests

- Metadata parsing and compatibility classification.
- Empty/application/legacy/newer/unsupported database detection.
- Active registry ordering and checksum validation.
- Legacy manifest IDs, names, and checksums.
- Gap, duplicate, collision, and divergent-history rejection.
- Schema fingerprint normalization.
- Epoch adapter source-shape classification.
- Swap-journal state transitions and recovery decisions.

### Historical fixture tests

Check in compact SQLite fixtures produced by released builds, not fixtures
generated only by the migration code under test. For epoch 0 include:

- baseline revision 1 with representative rows;
- revisions containing plugin registry data before and after permission grants;
- legacy GitHub project repository data;
- plans linked through the old single-session column;
- usage tables containing representative rollups and cursors;
- revision 8 as a no-op/stamping case;
- a pre-release current schema with no `app_migrations` table.

Every supported fixture must reach the same schema fingerprint and preserve its
expected domain data.

### Integration tests

- Fresh database creation records epoch 1/revision 8 without executing legacy
  migration callbacks.
- Existing revision 1 through 8 databases upgrade and stamp correctly.
- A failed transformation leaves the original database usable.
- Restart resumes after the last completed legacy migration.
- Restart recovers each swap-journal phase.
- A newer database is opened only far enough to classify it and is not written.
- An unsupported old database is not written.
- Migration backup retention remains limited to five completed backups.
- Foreign-key violations, integrity failures, and schema drift prevent
  publication.
- App startup does not expose the database or start scan workers until migration
  and swap recovery finish.

### Performance tests

Use generated databases at representative and high-percentile sizes. Record:

- fresh bootstrap duration;
- active migration duration;
- epoch rebuild duration;
- peak temporary disk usage;
- time spent with the application unavailable;
- restart/recovery duration after interruption.

The test should enforce sufficient free space for source, target, WAL, and
retained backup before beginning a rebuild. Insufficient space fails before the
copy starts.

---

## Implementation sequence

### Phase 1: Metadata and inspection

- Add `app_schema` types and compatibility classification.
- Split startup inspection from mutation.
- Introduce typed compatibility errors.
- Add tests against empty, current, legacy, newer, and malformed databases.
- Do not change the existing migration execution path yet.

### Phase 2: Current-schema bootstrap

- Add the complete epoch-1 schema bootstrap.
- Add full schema fingerprint comparison.
- Route only empty databases through the bootstrap.
- Prove fresh creation does not invoke migrations `001` through `008`.

### Phase 3: Epoch-0 consolidation

- Freeze the legacy manifest from migrations `001` through `008`.
- Move their executable behavior into one epoch-0 compatibility module.
- Preserve resumability and manual transaction semantics.
- Stamp verified databases at epoch 1/revision 8.
- Add historical fixtures and remove the individual files only after parity
  tests pass.

### Phase 4: Active runner conversion

- Start the active registry at revision 9.
- Validate only active post-checkpoint journal rows through the active registry.
- Update metadata and the journal atomically per migration.
- Keep the development migration command working through the new runner.

### Phase 5: Rebuild and swap infrastructure

- Implement temporary target creation and generic validation.
- Implement the recoverable swap journal and startup recovery.
- Test interruption at every durable phase.
- Keep the machinery unused in production until an epoch-1-to-2 adapter exists;
  exercising it in tests now prevents the next checkpoint from becoming an
  emergency redesign.

### Phase 6: Release operations

- Add a checkpoint checklist to the release documentation.
- Publish the supported epoch range in diagnostics.
- Define the location and retention policy for bridge releases.
- Add telemetry or local logs for migration start, source/target revision,
  duration, outcome, and recovery action without recording user data.

---

## Acceptance criteria

- A new user receives the complete current schema without executing any legacy
  migration.
- A user on any released revision 1 through 8 upgrades directly with all
  supported data preserved.
- Migrations `001` through `008` no longer exist as eight active permanent
  source files; one compatibility module and manifest replace them.
- Current-epoch upgrades remain resumable and checksum-validated.
- The current schema bootstrap and upgraded historical fixtures have equivalent
  schema fingerprints.
- An interrupted epoch replacement is automatically completed or rolled back
  without choosing between ambiguous files.
- Newer and unsupported-old databases are left byte-for-byte untouched.
- The repository has an enforced maximum active migration count and a documented
  checkpoint procedure.
- The application packages at most two previous epoch bridges.
- Backups and compatibility errors provide a clear recovery path before any
  destructive cleanup occurs.

---

## Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Bootstrap SQL drifts from Drizzle or raw usage tables | Full schema fingerprint comparison in CI; update bootstrap with every migration |
| Consolidation changes a released checksum or behavior | Freeze a compact manifest first; historical fixtures; compare old and consolidated upgrade results |
| Schema inspection accepts an unknown historical shape | Explicit supported-shape classification; fail closed; fixture every accepted shape |
| Rebuild drops semantically important data | Per-table preservation contract, count/digest checks, domain invariant tests, retained original |
| Crash occurs between filesystem renames | Durable swap journal and deterministic startup recovery |
| WAL contains committed data not present in the main file | Checkpoint and close before swap; sidecar interruption tests |
| A user skips more epochs than the app packages | Designated downloadable bridge release; untouched database and actionable error |
| Checkpoint becomes an excuse to edit history | Released bridge modules remain immutable; repairs are new migrations or explicit preflight repairs |
| Temporary copy exhausts disk | Preflight free-space estimate and early refusal |

---

## Reference conclusions

The design deliberately combines useful parts of the two inspected desktop
applications without copying their limitations.

- T3 Code keeps every SQLite migration and currently sends a fresh database
  through the full chain. Its useful patterns are one transaction per migration,
  progress reporting, resumability, and a separate V1-to-V2 database cutover.
- FocusQueue creates current versioned JSON documents directly, performs a
  small schema-on-read transformation, and proposes staging, validation, and
  atomic activation for larger migrations. Its SQLite ledgers use additive
  schema convergence only because they are optional and append-only.
- AgentKeeper should retain SQLite's transactional and relational guarantees,
  add FocusQueue-like current-state creation and staged epoch replacement, and
  avoid T3 Code's permanently growing fresh-install chain.

Inspected references:

- T3 Code migration registry and runner at commit `1736be9`:
  <https://github.com/pingdotgg/t3code/blob/1736be94ab94776e08d53f44d2c48968e12af857/apps/server/src/persistence/Migrations.ts>
- T3 Code V2 database initialization:
  <https://github.com/pingdotgg/t3code/blob/1736be94ab94776e08d53f44d2c48968e12af857/apps/server/src/persistence/initializeV2Database.ts>
- FocusQueue persistence architecture at commit `721cbe3`:
  <https://github.com/haelyra/FocusQueue/blob/721cbe32495d54a0e90847f7a3258577506c1931/Docs/Architecture/persistence.md>
- FocusQueue staged migration proposal:
  <https://github.com/haelyra/FocusQueue/blob/721cbe32495d54a0e90847f7a3258577506c1931/Docs/DATA_PORTABILITY_PLAN.md>
