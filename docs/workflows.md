# Workflows

Project workflows live in `.agentkeeper/workflows/*.md` (with global definitions
under `~/.agentkeeper/workflows`). Files begin with YAML frontmatter. Open
**Workflows** in a project session header to inspect definitions, supply JSON
inputs, start a manual run, inspect step outputs, cancel, or decide a waiting gate.
Definition errors prevent starting. The implemented step types are `action`,
`wait`, `agent`, and `gate`; `agency`, `plugin`, and `cleanup` report an unavailable
executor while authoring. A workflow can also start by itself, on a
[schedule or a provider event](#automatic-runs).

```yaml
---
name: Verify and approve
triggers:
  - manual: true
steps:
  - id: check
    type: action
    with:
      actionId: check
  - id: inspect
    type: agent
    with:
      assignment: Inspect the check and app; report evidence and unresolved issues.
  - id: approval
    type: gate
    with:
      prompt: Review the check receipt and worker evidence before approving.
---
```

Agent steps use the session from which the user starts the workflow or turns on automatic runs. API callers
can supply that parent session when starting a run; definitions may override it
with `with.parentSessionId` in the same project.

Agent steps require session orchestration enabled and an existing top-level solo
session in the same project. They use that session's harness, permissions, and
workspace, create an ordinary managed child assignment, and retain its IDs and
result. A waiting step reattaches to its saved assignment after restart. An
interrupted assignment fails visibly; it is never automatically redispatched.
Cancellation interrupts a pending worker through the existing session contract.

Waiting gates of every connected machine are listed in the **Inbox**, and in the
Workflows panel of the project. A run waits for as long as nobody answers, also
when no app is connected. A decision identifies an exact run, step, and attempt; the
first one persists transactionally and later ones are rejected. Paired devices can
answer through `workflows.gates` and `workflows.decide`; one without full access may
only reject. The iOS app has no screen for them yet. Approval survives restart; rejection blocks
dependent steps. Decisions and step outputs remain in workflow attempts.

Action steps use the workspace saved when the workflow starts. A ready dev server
is a successful action step and returns its URL. Action outputs include the
action run ID, workspace, revision, exit code, and
output tail. Agent outputs include assignment and session IDs and the worker's
result. Each workflow also retains a plan ID. These references identify evidence;
a worker completion or human approval does not itself prove that checks passed.

## Automatic runs

Automatic runs are off until you turn them on. Open **Workflows** in a session of
the project, enter the JSON inputs, open **Review the file**, read it, and choose
**Turn on automatic runs**. That turns on every schedule and event in the file, for
this project only; a global file needs it in each project.

The approval is bound to the exact file: its content hash, its scope, and the
project folder. If the file is edited, missing, invalid, or hidden by a project file
of the same name, automatic runs pause. To approve new content, inputs, or another
session, turn automatic runs off and review the file again. Putting back the
approved content also ends the pause, and a `runOnce` schedule then makes up one
missed run. Turning automatic runs off forgets their progress and leaves existing
runs alone; **Cancel** stops those.

- Only the account owner's desktop can turn automatic runs on: on the runtime's own
  computer, over SSH, or paired with a link for [another
  computer](remote-access.md#connect-another-computer). Paired phones, including those
  with full access, and MCP tokens cannot.
- Agent steps run under the session that turned them on, which must be one you
  started yourself. They keep its harness, permissions, and workspace, and fail
  visibly once it is deleted.
- Action steps run in the project folder and still need the project's actions to be
  trusted.
- If a run of the same workflow is still active, the new one is skipped, and the
  panel says so. Set `allowOverlap: true` only if runs can safely overlap.
- Inputs and history are stored as plain text. Keep secrets out of them. The panel
  shows the latest 50 runs and what started each.
- Removing the project, or moving it to another folder, turns automatic runs off. A
  project that has them is not dropped from the project list for being old.

### Where they run

The runtime that holds the project starts them. It does not need an app to be
connected, and no other runtime knows about the approval, so each one fires in
exactly one place.

| The project is on | Schedules fire |
| --- | --- |
| A server | Always, while its runtime runs |
| A disposable environment | While it is not suspended. A schedule does not wake one, so turn idle suspend off if you need it |
| This computer, with [**Keep agents running**](runtime/keep-running.md) on | Also after you quit AgentKeeper, until logout or restart |
| This computer, with it off | Only while AgentKeeper is open |

A schedule does not wake a sleeping computer.

The first time you turn on a schedule on this computer, the panel offers to turn
that setting on. It asks once.

### Schedules

```yaml
---
name: Weekday checks
triggers:
  - manual: true
  - schedule: '0 9 * * 1-5'
    tz: America/New_York
    catchUp: runOnce
steps:
  - id: check
    type: action
    with: {actionId: check}
---
```

A schedule has five fields: minute, hour, day of month, month, and day of week (0 or
7 is Sunday). They take numbers, `*`, lists, ranges, and steps such as `*/15` or
`10-40/5`, but no names. If both day fields are restricted, either one is enough.
`tz` is an IANA time zone.

The first run can be in the minute after you turn the workflow on. What happens to
runs missed while the runtime was stopped or the computer slept depends on `catchUp`:

- `skip`, the default, ignores them.
- `runOnce` makes up one run for all of them. `trigger.scheduledAt` is the first one
  missed, in UTC.

If several schedules of a file are due at once, the first in the file starts one run.

When the clock changes:

- **Daylight saving time.** A time that is skipped runs right after the gap, and a
  time that comes twice runs the first time. A schedule for every hour, with `*` in
  the hour field, follows elapsed time instead.
- **Corrections.** After the clock is set back by up to an hour, schedules wait until
  it has caught up, so nothing runs twice. After a larger change they go on from the
  new time.

### Precheck

```yaml
---
name: Fix failed checks
triggers:
  - event: pullRequest.checksFailed
    where: {baseBranch: main}
precheck: worth-running
steps:
  - id: fix
    type: agent
    with:
      assignment: Find out why the checks of the open pull request fail, and fix them.
---
```

`precheck` names a [project action](project-actions.md) that decides whether an
automatic run goes on. It runs in the project folder before the first step. Manual
runs do not use it.

| The action | The run |
| --- | --- |
| Exits with 0 | Goes on to the steps |
| Exits with another code, or reaches its `timeoutSec` (30 minutes by default) | Is **Skipped**. No step or agent starts |
| Is missing, not trusted, a server, or stopped by hand | Is **Failed**, and nothing ran after it |

The panel lists the run in each case, with the reason and the end of the output. The
precheck needs the same trust review as every project action; approving the workflow
does not replace it. The action does not get the values of the event.

While a precheck runs, its run counts as active: without `allowOverlap`, another one is
skipped. Other workflows do not wait for it. If the runtime stops before the action
ends, the precheck runs again at the next start, so use an action that can safely
repeat.

### Provider events

```yaml
---
name: Review delivery
triggers:
  - event: pullRequest.merged
    where: {baseBranch: main}
  - event: workItem.statusChanged
    where: {statusCategory: done}
steps:
  - id: review
    type: gate
    with:
      prompt: 'Review ${{ trigger.event }} and its payload before continuing.'
  - id: inspect
    type: agent
    with:
      assignment: Inspect the delivery and report any follow-up work.
---
```

Events come from the plugins on the same machine. GitHub and Jira run there and look
for changes every five minutes, also with no app connected. A plugin that runs only in
the desktop app sends its events to the connected machines, so they need an open app.

All fields of the optional `where` must match exactly.

- Pull request events need a GitHub remote of that repository in the project. Filter by
  `repo` (owner/name), `number`, `headBranch`, `baseBranch`, or `headSha`. Per approval,
  each one fires at most once for the same thing:

  | Event | Fires | At most once per |
  | --- | --- | --- |
  | `pullRequest.merged` | When it is merged | Pull request |
  | `pullRequest.opened` | When it is opened, also as a draft | Pull request |
  | `pullRequest.checksFailed` | When the first check fails, while others may still run | Head commit. Running a check again does not count |
  | `pullRequest.reviewReceived` | For each submitted review, also one with only comments | Review |
  | `pullRequest.changesRequested` | For each review that requests changes | Review |

  A review that requests changes is both a `reviewReceived` and a `changesRequested`.
  Reviews by the author of the pull request do not count: GitHub records replies to
  comments as reviews, so an agent that answers would start itself again.
- `workItem.statusChanged` needs a session or plan of the project linked to that Jira
  item. Filter by `workItemId` or `statusCategory` (`todo`, `in-progress`, `done`).
  The same category fires again only after another one was seen.

What is not reported:

- **Changes while the plugin was not running.** After a start or an
  update, the plugin first notes the current state. A check that failed before that
  starts nothing until another commit fails.
- **Changes between two looks.** A check that fails and passes again within five minutes
  can be missed.
- **Pull requests out of view.** The plugin cannot know which branches your sessions use,
  so it watches the 30 open pull requests of each repository that were updated last. It
  notes one that it has not seen before without reporting it, unless it is new.
- **Events during an active run.** Without `allowOverlap` they are skipped, not queued.

Watching takes one request per repository every five minutes. If GitHub limits requests
or fails, the plugin waits longer for that repository, up to an hour. The token needs
read access to pull requests, checks, and commit statuses.

Steps can read what started the run, for example `${{ trigger.payload.number }}` or
`${{ trigger.scheduledAt }}`. Use only fields that every trigger of the file has.

> **Do not trust these values.** Anyone who can open a pull request or review one can
> start a run, and chooses some of the values, such as the branch name. Do not put them
> into agent instructions. The agent also reads what those people wrote when it looks at
> the pull request, its code, or its logs. In a public repository, start with a gate
> instead of an agent.

### How it works

`WorkflowDispatcher` (`main/workflows/automation.ts`) checks every 15 seconds. One
transaction advances the approval in `workflow_automation` and inserts the run, so a
restart or a second check cannot start it twice. The approval keeps the last 500
occurrences it has handled. `shared/cron.ts` evaluates schedules.
After building, `node scripts/schedules-e2e.cjs` from `apps/desktop` tests it with
the real app; `--target=<lab host>` adds a server.
