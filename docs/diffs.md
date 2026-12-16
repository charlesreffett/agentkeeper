# Turn diffs and review notes

The **Diff** tab in the right panel shows what an agent changed in a turn, lets
you leave notes on lines, and can revert a turn. **Open diff** under an
assistant turn opens the tab on that turn. A file in **Git Changes** opens the uncommitted
diff at that file, and the button on a file's header opens the file itself.

## Sources

| Source | Compares |
| --- | --- |
| Turn | The worktree when the turn started and when it ended |
| Uncommitted | `HEAD` and the current worktree, including untracked files |
| Branch | The merge base with the default branch and `HEAD` |
| Commit | A commit (latest 100) and its first parent |

"Other writers" marks a turn during which another AgentKeeper agent worked in
the same worktree, so its diff may include that agent's edits. Edits made by you
or other programs during a turn are also included and are not detected.

## Snapshots

`main/turn-snapshots.ts` captures the worktree when the harness takes an input
and again at the result. Each capture copies the index to a temporary directory,
runs `git add -A` there, and stores a commit under
`refs/agentkeeper/turns/<agentLocalId>/<turn>-{start,end}`. The real index,
`HEAD`, and the stash are never written. Ignored files are not captured.

Metadata is in `turn_snapshots`. A turn has no snapshot, and `skip_reason` says
why, when untracked files exceed 50 MB or Git fails. General chats and folders
outside Git are not recorded.

The input is delivered only after the start snapshot finishes. In a repository
with 50,000 files a snapshot took about 0.7 seconds on an Apple silicon Mac.

## Limits

A diff lists up to 1,000 files. A file's content is omitted above 10,000 changed
lines or 512 KB, or once the whole diff reaches about 8 MB. The pane says when
content was omitted. Files above 3,000 displayed lines are not highlighted.

## Review notes

Click a line number, Shift-click to extend the range, and add a note. **Send
notes to composer** inserts all drafts into the message box and marks them sent;
nothing reaches the agent until you send the message.

Notes find their line again by matching the saved snippet. A note shows as
outdated when the snippet is missing from the displayed diff or matches more
than one place. Task cleanup archives the notes of a removed worktree.

## Reverting a turn

Revert applies the reverse of the turn's diff with a three-way merge. It is
refused while any agent is mid-turn in that worktree. The merge runs in a
temporary index first, so a conflict changes no files. Later edits that do not
conflict are kept.

The revert is recorded as a turn of its own, which is what **Undo last revert**
reverts. The button lasts until you switch worktrees; after that, select the
recorded turn and revert it. The agent is told about reverts and undos with its
next message.

## Cleanup

Deleting a session or cleaning up a task removes its refs. Git then collects the
objects on its normal schedule. `pruneTurnRefs` accepts an agent or a worktree.

## Verification

After `pnpm build`, from `apps/desktop`:

```
node scripts/diffs-e2e.cjs                         # IPC and index check
node scripts/diffs-e2e.cjs --live                  # real Claude and Codex turns
node scripts/diffs-e2e.cjs --live --harness=codex --shots=/tmp/shots
```

The live run uses your harness accounts and an isolated profile and repository.
It checks the turn diff, a note's path into the composer, revert, undo, and that
the index is byte-identical afterward.
