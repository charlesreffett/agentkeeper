#!/usr/bin/env node
// Rewrites migrations.lock.json from the current migration and bridge code.
// `pnpm db:check` still rejects any change to an entry that has shipped.
import { runLock } from './shared.mjs'

if (!runLock()) process.exit(1)
console.log('Updated apps/desktop/src/main/db/migrations.lock.json. Review the diff before committing.')
