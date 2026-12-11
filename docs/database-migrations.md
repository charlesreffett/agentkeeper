# Desktop database migrations

This is the working guide for changing AgentKeeper's desktop SQLite schema. It
applies to people and to coding agents in any harness. The design rationale is
in [`plans/sqlite-migration-checkpoints.md`](plans/sqlite-migration-checkpoints.md);
the release checklist is in [`releasing.md`](releasing.md#database-checkpoint-checklist).

Every rule below is enforced by `pnpm db:check`, which runs in the required CI
`Tests` check on every pull request and gates every production release. If a check fails, its message
names the step that was skipped. Fix the step; never weaken or skip the check.

## Commands

| Command | Use it to |
| --- | --- |
| `pnpm db:new-migration <name>` | Add the next schema revision |
| `pnpm db:cut-epoch` | Retire the active migrations behind a new checkpoint |
| `pnpm db:fixture <ref>` | Build a fixture database with the code at a tag or merged commit |
| `pnpm db:lock` | Record migration and bridge identities in `migrations.lock.json` |
| `pnpm db:check` | Run the release-history checks and the database test suite |
| `pnpm db:test [files]` | Run database tests only (`pnpm test` runs every suite) |

The database tests run under Electron's Node runtime because `better-sqlite3`
is built for Electron. Set `ELECTRON_PATH` if `require('electron')` cannot find
the binary in your checkout.

## Changing the schema

1. Make sure a fixture exists for the revision users will upgrade from. If
   `db:new-migration` reports one is missing, build it from merged code:
   `pnpm db:fixture origin/main`.
2. `pnpm db:new-migration add-session-tags` creates
   `core-migrations/NNN_add_session_tags.ts`, registers it, and bumps
   `CURRENT_SCHEMA_REVISION`.
3. Implement `up()` and replace the `TODO` checksum description with an exact
   description of the change.
4. Make the same change to `currentSchemaSql` in `core-migrations/current-schema.ts`.
   Fresh installs use that snapshot and never run migrations; the fixture
   tests fail if the snapshot and the upgrade path disagree.
5. Update `schema.ts` (Drizzle) and `core-migrations/verify.ts` when queries
   depend on the change.
6. `pnpm db:lock`, then `pnpm db:check`.

A migration that has shipped in a `desktop-v*` release is immutable. To change
its effect, add a new migration. `db:check` compares the lockfile against every
release tag and rejects any change to a released entry, even if the lockfile
was regenerated.

## Cutting an epoch

Cut a new epoch when the active window reaches 25 migrations
(`db:new-migration` refuses the 26th), or earlier for a redesign that is safer
as a rebuild than as in-place alterations.

1. Make sure every revision in the current epoch has a fixture. The last one
   comes from `pnpm db:fixture origin/main` after the epoch's final migration
   has merged.
2. `pnpm db:cut-epoch` freezes the current schema as the next epoch's
   checkpoint, generates the bridge, deletes the active migration files,
   resets the registry, bumps the constants, and moves the support floor when
   more than two previous epochs would be packaged.
3. Implement `copy()` in the generated `epoch-upgrades/epoch-N-to-N+1.ts` for
   every listed source revision. Remove the `TODO(cut-epoch)` marker. Declare
   disposable tables explicitly; never drop data silently.
4. `pnpm db:lock`, then `pnpm db:check`. Every fixture from earlier epochs must
   cross the bridge with its rows intact.
5. Follow the checkpoint checklist in `docs/releasing.md`, including the
   bridge release when the support floor moved.

Bridges and checkpoint files are immutable once released. Repair a released
bridge with a later migration or an explicit preflight repair.

## What the checks enforce

- The lockfile matches the code, and released lock entries match every
  `desktop-v*` tag.
- `CURRENT_SCHEMA_REVISION` matches the end of a contiguous active registry,
  with one registered file per migration and no stray migration files.
- At most 25 active migrations and at most two packaged previous epochs.
- A packaged, finished bridge exists for every supported previous epoch, and
  targets its checkpoint's recorded baseline.
- A fixture exists for every revision users can upgrade from, and for the
  first and last revision of each supported previous epoch.
- Every release tag's schema is covered by a fixture, and every fixture was
  built from released or merged code, never from the code under test.
- Every supported fixture upgrades through the real startup path to the
  current schema fingerprint with integrity, foreign keys, and row counts
  intact.
- The frozen epoch-0 module reproduces the released upgrade data exactly.
