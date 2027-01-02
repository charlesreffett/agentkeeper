# Session orchestration

Enable **Settings → General → Experimental → Session orchestration**, then start
or resume a stopped chat after loading the updated application.

The lead uses `assign_sessions` by default for useful independent subtasks,
creating named child chats grouped under the lead in the Sessions sidebar. For
requests to independently assess several areas, it assigns each area before
combining the results into a report. Each assignment preserves the user’s
constraints, including read-only restrictions. Read-only reviews share the
workspace unless the user requests worktrees. Trivial or indivisible work stays
in the lead chat. Native subagents are used when requested or when managed
sessions are unsuitable; they do not create grouped child chats. User requests
to avoid delegation take precedence.

## Activity and lifecycle

The Agents panel lists native workers and managed child chats. Managed children
open as full chats and remain grouped under their parent in the sidebar. Claude
native workers expose their saved/live transcript. Codex native workers expose
coordination snapshots, including the supplied prompt and reported worker states
and results; this does not provide their full internal transcript.

Stopping a parent stops its pending managed assignments. Completed results remain
available. `cancel_assignments` stops selected pending assignments. Follow-ups use
`assign_sessions` with a new key and the existing worker's `sessionId`; target and
workspace options cannot be changed on a follow-up.

## Lead and assignment activity

The Agents panel pins the lead above managed child chats. From a child, **Return
to lead** opens its originating conversation; siblings remain accessible in the
same panel. The managed summary separates running assignments, workers needing
attention (including pending approvals, failures, and interrupted outcomes), and
completed results awaiting collection by the lead. Native workers retain their
own status rows.

Expand an outcome under its worker to inspect the saved report and assignment
creation time. Viewing a report does not collect it or accept the overall task.
A follow-up on the same worker keeps earlier outcomes available. Activity refreshes
while the panel is open; a failed refresh shows an explicit retrying state.

## Managed worker targets

Call `delegation_capabilities` before selecting a different harness or model.
`assign_sessions` supports `claude-code`, `codex`, and `opencode`, and validates an
explicit model against that harness's available models. A worker inherits the
parent's permission mode on the same harness. Cross-harness delegation from a
restricted parent is rejected because equivalent enforcement cannot be guaranteed.

Assignments use a shared workspace by default. Set `isolation: "worktree"` to
create an owned worktree through the existing project setup/trust path. It starts
at the parent's HEAD, or the supplied `baseRef`. Uncommitted changes are not
copied. Worktrees are retained for inspection and normal cleanup if launch fails.
Worktrees of one repository are created one at a time, waiting a few seconds for
a Git lock held by another process. If creation itself fails, the branch and
folder it made are removed unless the branch has commits; nothing that existed
before is touched.

An assignment that fails before its worker starts has the status `not_started`,
and sending it again with the same `key` runs it. Every other status returns the
existing assignment, including a follow-up whose delivery failed, because the
work may already have run.

## Cross-machine delegation

New workers run locally unless the lead specifies a destination or requests balancing. To enable
remote work, [configure delegation](runtime/running-a-server.md#delegation)
with execution access and enable Session orchestration on each runtime.
Existing discovery grants stay discovery-only. The source lead requires
full access. The receiving runtime enforces the worker grant independently. A project selection sets the starting directory and does not sandbox
commands.

1. Call `delegation_capabilities` for local harnesses and authorized destinations.
   The destination advertises cached models and verifies availability at launch.
2. Pass `destination: { linkId, projectId }` to `assign_sessions` using the IDs
   returned by discovery. The destination needs an existing clone of the project.
   Choose `isolation: "worktree"` to exchange code. The worker starts from the
   parent's HEAD in its own checkout, without setup commands. A shared checkout
   must already be clean and at that HEAD, and returns only a report.
   Uncommitted files stay on the source.
3. To authorize a second hop, set `allowDelegation: true` on the first assignment.
   The middle runtime must have its own execution link to the last machine.
   Each parent collects its immediate worker’s report via `assignment_results`
   and reports back up the chain. The first and last machines need no direct link.
4. Use the returned session ID for follow-ups. The worker keeps its destination,
   permissions and checkout. After a disconnect, wait for reconciliation. Only
   a confirmed `not_started` permits a retry with the same key.

### Automatic placement

For a new worker, use `balance: true` with `isolation: "worktree"` and omit
`destination` only when any eligible linked runtime is authorized to receive
the assignment and committed code. Updated grants advertise a fingerprint of
the primary Git remote for each allowed project. Older grants require an
explicit destination. Matching ignores the transport used to clone a repository.

The scheduler skips missing or ambiguous matches and checks the requested
harness, model and onward delegation permission. It chooses the fewest
queued or running remote workers, including reservations in this batch.
When no eligible destination is available, the request is rejected.
Follow-ups stay with their original worker.

### Code

Commits move over the link in both directions, so no machine in the chain
needs GitHub access and nothing is pushed.

- **To the worker.** If the destination lacks the parent's HEAD, AgentKeeper
  sends the missing commits before launch. The two clones must share an
  ancestor. Otherwise nothing is sent and the assignment is `not_started`.
- **Back to the parent.** When the worker's turn ends, its commits are verified
  and saved under `refs/agentkeeper/assignments/<assignment id>` in the parent's
  repository. No branch, index, or checkout changes. The report and the commits
  normally arrive together. If the link drops, the report arrives first and the
  transfer resumes later.
- **`code.state`** in `assignment_results` is `ready`, `transferring`, `none`, or
  `failed`. After a failure the commits are still on the worker's branch.
  `dirty` means the worker left uncommitted files, which are not transferred.
- **Review.** Open the **Agents** panel and choose **Review changes** for the
  complete diff.
- **Integrate.** `integrate_assignments` merges results in order into a new
  worktree at the parent's HEAD. It stops at the first conflict and leaves it
  there to resolve. Rerun checks in that worktree before publishing.
- **Second hop.** The middle worker merges its own workers' `code.ref` into its
  worktree, and those commits return with its own.

A transfer is limited to 256 MB. Submodule contents and Git LFS objects are not
included. Private dependencies need their own credentials on the worker. Refs
are kept until you remove them with `git update-ref -d <ref>`.

## Reviews

For reviews and rechecks, the lead is instructed to start a fresh managed reviewer
by default, supplying the original brief, acceptance criteria, prior findings, and
objections. An isolated reviewer needs an accessible commit or a complete patch,
including relevant new files. Small findings can be fixed directly. The lead
continues an existing reviewer when the user asks to keep working with it, and
cancels unnecessary delegates when the user asks for fewer or none.

This is a model-facing review policy, not a mandatory approval gate for commits,
merges, or every task. Actual delegation remains the model's decision.

## Lead continuation and user priority

Managed assignment outcomes are saved independently of the lead's transcript.
They do not interrupt an active lead turn. At the next idle boundary, AgentKeeper
batches pending outcomes into one continuation of the authorized work. Running
workers continue independently; the lead evaluates blockers and dependencies
from the batch rather than the app ranking technical findings.

User input takes priority over a background continuation, including input arriving
while that continuation is being prepared. Existing harness steering and queued
input behavior remains in effect. Routine progress does not wake the lead.
Approvals retain their existing approval flow.

Reading finished outcomes through `assignment_results` marks them collected and
avoids an unnecessary continuation. Stop suppresses pending continuations as well
as canceling pending assignments. Saved results remain readable. Delivery state
is persisted: a continuation claimed before a crash is not automatically replayed,
because it may already have performed side effects. Uncollected pending results
remain available and can be dispatched after the next normal lead turn; startup
does not automatically start a lead for historical results. Outcomes completed
before this feature was installed are treated as already collected.

This scheduling applies to app-managed assignments. Provider-native subagent
notifications remain under the harness's delivery rules.
