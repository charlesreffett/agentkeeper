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
Workers run on the local machine; linked-machine execution is not supported.

## Reviews

For reviews and rechecks, the lead is instructed to start a fresh managed reviewer
by default, supplying the original brief, acceptance criteria, prior findings, and
objections. An isolated reviewer needs an accessible commit or a complete patch,
including relevant new files. Small findings can be fixed directly. The lead
continues an existing reviewer when the user asks to keep working with it, and
cancels unnecessary delegates when the user asks for fewer or none.

This is a model-facing review policy, not a mandatory approval gate for commits,
merges, or every task. Actual delegation remains the model's decision.
