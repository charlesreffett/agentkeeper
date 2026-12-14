# Spike: routing Claude permission prompts to AgentKeeper

Plan `ade-01-approvals`, step 1. Run on 2026-12-14 against Agent SDK 0.3.214 and
Claude Code CLI 2.1.346, model `claude-haiku-5-5`, with a throwaway script that
started `query()` with an in-process SDK MCP server (`createSdkMcpServer`) and
`permissionPromptToolName: 'mcp__agentkeeper__approval_prompt'`. No production
code was changed.

## Result: the route works without `canUseTool`

The SDK option `permissionPromptToolName` makes the CLI call an MCP tool for every
permission decision it would otherwise prompt for. An in-process SDK MCP tool
receives the call, so the decision is made in AgentKeeper's main process and only
a tool name crosses into SDK options.

### What the tool receives

```json
{
  "tool_name": "Bash",
  "input": { "command": "touch DENYME.txt", "description": "Create empty file DENYME.txt" },
  "tool_use_id": "toolu_012oHWaEdH6gZm25BgWvpeaW"
}
```

- The handler's second argument (`extra`) carries `signal` (aborted when the
  session aborts), `requestId`, and `_meta["claudecode/toolUseId"]` (same id).
- Fields beyond these three are not sent. A zod shape that only declares
  `tool_name`, `input`, `tool_use_id` is enough.

### What the tool must return

A single text block whose text is JSON matching the SDK's `PermissionResult`:

```json
{ "behavior": "allow", "updatedInput": { "...": "original or edited input" } }
{ "behavior": "deny",  "message": "shown to the model as the tool error" }
```

- `allow` must echo `updatedInput` (pass `input` through unchanged when not editing).
- `deny` surfaces to the model as an `is_error` tool result with the message, and
  the turn's `result.permission_denials` lists it.
- `updatedPermissions` (for "always allow") and `interrupt` are part of the same
  type; not exercised here, to verify during adapter wiring.

## Behaviour by permission mode

| Mode | `touch a.txt` (Bash) | Write new file | Tool called? |
|---|---|---|---|
| `default` / `manual` | asks | asks | yes, for both |
| `acceptEdits` | allowed (CLI treats `touch` in cwd as an edit) | allowed | no |
| `auto` | allowed by the CLI's own review | allowed | no (only risky actions reach the tool) |
| `plan` | — | — | yes: **`ExitPlanMode` itself** is routed to the tool, then later Bash/Write too |
| `bypassPermissions` | never asks | never asks | no |

Read-only commands (`echo`) are allowed by the CLI before any prompt in every mode.

**Plan mode:** approving the plan arrives as `tool_name: "ExitPlanMode"` with
`input.plan` (markdown). The approval card needs a plan view for this case. After
approval the session runs in the default mode and prompts for writes.
Side effect seen: plan mode writes the plan to `~/.claude/plans/<slug>.md`.

## Subagents

A background `Agent` subagent's Bash call reached the same tool. The call itself
has no agent id, but its `tool_use_id` matches a streamed `assistant` `tool_use`
block whose `parent_tool_use_id` is the `Agent` call's id. Attribution =
look up `tool_use_id` in the session's event stream (`main/agent.ts` already reads
`parent_tool_use_id`). The tool_use event normally arrives before the approval
call; the adapter should wait briefly (~250 ms) for it before falling back to
"session · subagent".

## Deny rules under full access

`permissionMode: 'bypassPermissions'` with `disallowedTools: ['Bash(touch:*)']`
denied `touch a.txt` with "Permission to use Bash with command touch a.txt has
been denied." and still allowed Write. So forbidden policy rules can be enforced in
full access by compiling them into `disallowedTools` patterns.

## Long waits

A handler that waited 150 s before answering worked; the command ran after the
answer. The CLI enforces a per-call MCP limit configurable with
`MCP_TOOL_TIMEOUT`; its default wasn't determined. Recommendation: when approvals
are enabled, set `MCP_TOOL_TIMEOUT` in the Claude child env to a long value and
have the broker expire requests itself (configurable, default 30 min) with a deny
message, so the limit is AgentKeeper's choice. Verify with a >10 min wait during
live verification.

## Hiding the tool from the model

The approval tool is an ordinary MCP tool, so the model sees it too. Adding its
name to `disallowedTools` removes it from the model's context while the CLI still
routes permission prompts to it (verified: the model listed no approval tool and
the Bash prompt still arrived).

## Notes for the next steps

- `CLAUDE.md` says functions can't cross the SDK's serialization boundary. In-process
  MCP tool handlers are functions and work, so the premise may be stale for
  `canUseTool` too. This plan keeps the rule and uses the tool route, which needs
  no exception.
- Map `tool_name` → card kind: `Bash` → command; `Edit`/`Write`/`MultiEdit`/`NotebookEdit`
  → file-edit (build a diff from `input`); `ExitPlanMode` → plan; others → tool.
- Pass `extra.signal` to the broker so an aborted session cancels its pending card.
