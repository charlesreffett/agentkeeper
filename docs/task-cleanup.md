# Task completion cleanup

Use **Finish task** from a session's action menu or a plan's detail page. The dialog previews sessions to stop, worktrees to remove or keep, safety reasons, and archive tags. Confirming creates a persisted cleanup run and shows progress. **Settings → Worktrees** lists ownership, branch, age, status, and safety by project, with a bulk action for safe worktrees. The same settings page controls whether a linked merged pull request or completed Jira item offers cleanup, starts it automatically, or does nothing.

## Safety

AgentKeeper only removes worktrees it created or backfilled from a session under the project's worktree root. The main checkout and foreign worktrees are never removed. A worktree is kept if it has uncommitted or untracked files, a running task or approval, or another live or parked session or agency runtime. The dialog can explicitly authorize `--force` for an individual dirty worktree. That choice does not override ownership or liveness checks. Ignored files do not count as dirty.

For an unmerged branch, cleanup creates a local `archive/<branch>` tag at its current HEAD before removal. A conflicting tag name gets a suffix. Pushing the tag to `origin` is optional. A failed push leaves the local tag and is recorded in the report. Merged, squash merged, cherry picked, provider reported merged, and already archived heads need no new tag.

The worktree's `worktree.removing` actions run before removal. A failed action keeps the worktree. Running servers are stopped only after the safety preflight; running tasks block cleanup. Cleanup never marks a plan complete or accepts a task. Acceptance remains an explicit, separate action. Cleanup runs and their journals are stored in SQLite. An interrupted run resumes at the next startup and reevaluates safety before touching each worktree. Completed removals and archive tags are recognized when retried.

After a worktree is removed, cleanup deletes turn snapshot refs for agents whose sessions used that worktree. It only deletes refs below `refs/agentkeeper/turns/<agentLocalId>/`, using each ref's observed value so a concurrently changed ref is preserved. Review notes keep their feedback status. Before cleanup starts, its persisted report snapshots feedback bodies and snippets, worker results and delivery state, and the handoff record (changes, checks, unresolved decisions, next action). Settings → Worktrees exposes this history after removal. Ref deletion is journaled with counts in the cleanup report. If the app stops or either operation fails after removal, startup recovery finishes the remaining work.

If a different worktree has reused the removed path before recovery, cleanup keeps that folder and leaves the old refs untouched for manual review.

## Provider triggers

The GitHub plugin checks merged pull requests during its existing refresh and emits an event after its merge command. The Jira plugin emits a status change after its work item transitions. The host matches the pull request head branch to a session worktree, or the Jira item ID to a linked session or plan. The default setting is **Ask me**. Offers appear in the app and can open the same preview dialog.

## Verification

Run `pnpm typecheck`, `pnpm build`, `pnpm --filter desktop test`, and `pnpm db:check`. The safety and cleanup tests use temporary Git repositories to cover merged and archived branches, dirty and shared worktrees, PR merge evidence, artifact cleanup, and recovery after a failure. Provider trigger tests use a synthetic merge event; checks against connected GitHub and Jira accounts remain a separate manual verification step.
