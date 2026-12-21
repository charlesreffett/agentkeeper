# Workflows

Project workflows live in `.agentkeeper/workflows/*.md` (with global definitions
under `~/.agentkeeper/workflows`). Files begin with YAML frontmatter. Open
**Workflows** in a project session header to inspect definitions, supply JSON
inputs, start a manual run, inspect step outputs, cancel, or decide a waiting gate.
Definition errors prevent starting. The implemented step types are `action`,
`wait`, `agent`, and `gate`; `agency`, `plugin`, and `cleanup` report an unavailable
executor while authoring. Schedule/event schemas remain descriptive; this slice
adds no schedule/event dispatcher.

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

Agent steps use the session from which the user starts the workflow. API callers
can supply that parent session when starting a run; definitions may override it
with `with.parentSessionId` in the same project.

Agent steps require session orchestration enabled and an existing top-level solo
session in the same project. They use that session's harness, permissions, and
workspace, create an ordinary managed child assignment, and retain its IDs and
result. A waiting step reattaches to its saved assignment after restart. An
interrupted assignment fails visibly; it is never automatically redispatched.
Cancellation interrupts a pending worker through the existing session contract.

Gate decisions are available only through trusted desktop IPC. They identify an
exact run, step, and attempt; the first decision persists transactionally and
subsequent decisions are rejected. Approval survives restart; rejection blocks
dependent steps. Decisions and step outputs remain in workflow attempts.

Action steps use the workspace saved when the workflow starts. A ready dev server
is a successful action step and returns its URL. Action outputs include the
action run ID, workspace, revision, exit code, and
output tail. Agent outputs include assignment and session IDs and the worker's
result. Each workflow also retains a plan ID. These references identify evidence;
a worker completion or human approval does not itself prove that checks passed.
