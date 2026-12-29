# Project actions

Project actions are commands a project declares for AgentKeeper to run in its
checkout and worktrees: install dependencies, start a dev server, run the
build/test gate, and tear down per-worktree state. They work for any language.
`run` is a shell command.

They run from four places:

- **Lifecycle events.** `worktree.created` runs after AgentKeeper creates a
  worktree. `worktree.removing` runs before it removes one.
- **The session header.** The "working in" strip shows Setup, Dev, Check, and
  a menu with custom actions and the run history.
- **Agents.** The MCP tools `list_project_actions` and
  `run_project_action(id)` are available in solo sessions and agency members.
- **Features.** `review_push` runs `check` before the reviewer. Workflows run
  actions as steps, and as a [precheck](workflows.md#precheck) of automatic runs.

## Files

| File | Committed | Purpose |
| --- | --- | --- |
| `.agentkeeper/project.json` | yes | Shared actions |
| `.agentkeeper/project.local.json` | no (git-ignore it) | Personal overrides. An action here replaces the shared action with the same id. |

Both files are read from the **registered project checkout**, never from a
worktree. An agent that edits its worktree's copy does not change what
AgentKeeper runs. If an agent edits the checkout's copy, the config is no
longer trusted (see below).

Add `"$schema": "https://raw.githubusercontent.com/charlesreffett/agentkeeper/main/docs/schema/project.json"`
for editor autocomplete. The schema is [`schema/project.json`](schema/project.json).

```json
{
  "$schema": "https://raw.githubusercontent.com/charlesreffett/agentkeeper/main/docs/schema/project.json",
  "actions": {
    "setup": { "run": "pnpm install", "on": ["worktree.created"], "copy": [".env*"] },
    "check": { "run": "pnpm typecheck && pnpm test", "timeoutSec": 1200 },
    "dev": { "run": "pnpm dev", "port": 5173 },
    "cleanup": { "run": "docker compose down", "on": ["worktree.removing"] }
  }
}
```

### Action fields

| Field | Meaning |
| --- | --- |
| `run` | Required. Runs with `$SHELL -lc` on macOS and Linux (a login shell, so the PATH from nvm, cargo, and similar tools is set) and `cmd.exe /d /s /c` on Windows. |
| `windows`, `macos`, `linux` | Replace `run` on that OS. |
| `label` | Button label. Reserved ids get a translated default. |
| `cwd` | Folder relative to the worktree root. It must stay inside the worktree, and symlinks are resolved before the check. |
| `env` | Extra environment variables. |
| `kind` | `task` runs to completion and reports an exit code. `server` keeps running in a terminal tab, one per worktree and action. `dev` defaults to `server`, and every other id defaults to `task`. |
| `port` | Base port. A server is ready once `PORT` accepts connections on 127.0.0.1 or ::1, and its URL is `http://localhost:<port + offset>`. |
| `on` | `worktree.created` and/or `worktree.removing`. |
| `copy` | Globs copied from the main checkout into a new worktree before `worktree.created` actions run, typically ignored files such as `.env`. Existing files are never overwritten, and copies never follow symlinks out of either tree. |
| `timeoutSec` | Tasks are stopped after this many seconds (default 1800). For servers, this is how long to wait for the port (default 120). `worktree.removing` actions default to 120. |

On a remote runtime, actions run on that machine and the button bar works the
same. A server's address opens that machine's port in the in-app browser. The
menu beside it opens the page in the system browser or copies an address that
works on this computer. See [browser.md](browser.md#pages-of-a-remote-session).

Reserved ids: `setup`, `dev`, `check`, `cleanup`. Other ids show in the
overflow menu.

### Environment

Every action gets these variables:

- `AGENTKEEPER_PROJECT_PATH`
- `AGENTKEEPER_WORKTREE_PATH`
- `AGENTKEEPER_ACTION`
- `AGENTKEEPER_PORT_OFFSET`
- `PORT` (`port + offset`), when `port` is set

The main checkout's offset is 0. Each worktree gets a stable offset in steps
of 10, stored in the database and released when the worktree is removed. Two
worktrees can therefore run the same dev server side by side. Values in `env`
override the variables above.

## Environments

The same files can declare an `environments` section with recipes for disposable
machines. They are part of the trust review below. See
[runtime/environments.md](runtime/environments.md).

## Workspace trust

Nothing runs until the user trusts the exact commands.

- Trust is stored per project as the sha256 of the resolved actions: id,
  command after the OS override, cwd, env, kind, port, lifecycle events, copy
  globs, timeout, and whether the local file defined it. Labels are not part
  of the hash.
- Any change to either file produces a new hash and needs a new review.
  Reverting the change restores the earlier trust.
- The trust dialog lists every command as it will run on this OS and marks
  local overrides. Trusting sends the hash the user saw. If the files changed
  while the dialog was open, nothing is trusted and the dialog shows the new
  commands.
- A file that fails validation contributes no actions, so a half-valid config
  never runs partially.

When the config is untrusted:

| Caller | Behavior |
| --- | --- |
| Session header | Opens the trust dialog, then runs the action if the user trusts it |
| Agent (`run_project_action`) | Returns an error telling the agent the user must trust the actions, and shows a "Review" toast in the app |
| Lifecycle hooks | Skipped, including copies, with a warning toast. The worktree is still created or removed. |
| Push review | `check` is not run, and the review prompt says so |

Trust is managed in **Settings → Project actions**. That page also edits both
files with live validation and warns when `project.local.json` is not
git-ignored.

## Agents and approvals

`run_project_action` treats the action's command like a Bash command:

- `forbidden` command-policy rules block it.
- In permission modes that ask, the approval broker shows the command and
  its effective folder before it runs. Session grants and `allow` rules apply
  as usual. A mode the harness never reported is treated as one that asks.

The output returned to the agent is the last 12,000 characters, with ANSI
escapes removed. The agency preamble tells agents to use `check`, `setup`, and
`dev` instead of guessing commands.

## Lifecycle hooks

- **`worktree.created`**: the `copy` globs of the hooked actions are copied,
  then each action runs in order. Failures show a toast with the last lines of
  output and are recorded in the run history. The worktree is kept. Session
  launch waits for setup; a "Running setup…" toast shows progress.
- **`worktree.removing`**: live runs in the worktree are stopped, then each
  action runs. `worktrees.remove` stops at the first failure and returns
  `{ removed: false, cleanup }`. Calling it again with
  `ignoreCleanupFailure: true` continues with the removal. No screen removes
  worktrees yet, so the continue/abort prompt belongs to whichever feature
  adds removal.

## Push review

When `check` exists and is trusted, `review_push` runs it with trigger
`feature` before calling the reviewer:

- If it fails or times out, the review is recorded as `changes_requested`. The
  check's output is the blocker finding, and the model reviewer is skipped.
- If it passes, the review prompt notes that.
- An agent calls `review_push`, and the agent controls the worktree's scripts.
  So the check goes through the same command policy and approval mode as
  `run_project_action`. If it is denied, the check is skipped and the review
  prompt says why.

## Run history

Every run is stored in `action_runs` with:

- trigger (`user`, `lifecycle`, `agent`, or `feature`)
- agent id
- status
- exit code
- URL
- the last 64 KB of output

Runs that were still open when the app quit are marked `interrupted` at the
next startup. Live runs are stopped on quit.

## For feature authors

`main/project-actions.ts` exports:

- `getAction(projectPath, id)`
- `runAction(options)`, which waits for a task to exit or a server to become
  ready
- `startAction(options)`, which returns as soon as the action starts
- `runCheckFor(projectPath, worktreePath, agentLocalId)`

`startAction` and `runAction` throw `TrustRequiredError` when the config is
untrusted. Handle it by calling `publishNotice({ kind: 'trust-required' })`
rather than running anything another way.
