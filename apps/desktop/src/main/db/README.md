# Desktop database

Do not edit migrations, the schema snapshot, bridges, fixtures, or
`migrations.lock.json` by hand. Use the `pnpm db:*` commands described in
[`docs/database-migrations.md`](../../../../../docs/database-migrations.md),
and run `pnpm db:check` before pushing. CI and the release workflow reject
schema changes that skip a step.
