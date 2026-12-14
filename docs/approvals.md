# Approvals and command policy

AgentKeeper can stop an agent before it runs a command, edits a file, calls a
tool, or leaves plan mode. Someone then answers from the desktop or the iOS
companion. Command policy rules sit on top of that: they allow, always ask
about, or block shell commands, without anyone answering.

## Permission modes

Full access is still the default, and in full access nothing asks. Modes that
can ask are offered only on harnesses that route approvals
(`capabilities.approvals`):

| Harness | Asking modes | How requests arrive |
|---|---|---|
| Claude Code | manual, acceptEdits, auto, plan (on exit) | `permissionPromptToolName` → in-process MCP tool `approval_prompt` (see [the spike](spikes/approvals.md)) |
| Cursor, Grok (ACP) | whatever modes the agent reports | `session/request_permission`. Cursor asks in `agent` mode for commands outside its own allowlist. Grok reports no modes and ran commands without asking when tested. |
| OpenCode | none of its own; asks when its config has `"ask"` rules | `permission.asked` events, answered on `/permission/:id/reply` |
| Codex (opt-in: `AGENTKEEPER_CODEX_APP_SERVER=1`) | read-only, workspace-write (approval policy `untrusted`) | app-server `item/commandExecution/requestApproval` and `item/fileChange/requestApproval`; without the flag, sessions use `codex exec` and never ask |

`canUseTool` is still banned: functions can't cross the SDK's serialization
boundary. The Claude route uses a tool name only.

## The broker

`main/approval-broker.ts` owns every pending request.

- Requests are stored in the `approvals` table (migration 012). Rows left pending
  when the app quits are marked `expired` at the next start, because their
  agents are gone.
- A request that nobody answers within 30 minutes expires. The agent receives
  a denial.
- Stopping a session cancels its pending requests.
- "Allow for this session" grants repeats of the same thing for that agent.
  For commands that means the exact command text; for edits, the same tool.
  Plans are never granted.
- Every decision records who made it: `desktop`, `mobile`, `policy`,
  `session-grant`, or `system`.

Agencies run unattended, so their members always start in full access and never
ask. Forbidden rules, including those in a role's `policy`, still apply to
members where the harness enforces them in full access (Claude). The broker
labels any member request with the member's name in the entry session, ready
for when agencies accept an asking mode. Claude subagent requests show a subagent label, matched through the `Agent` or
`Task` tool call that started the subagent.

### Surfaces

- **Desktop:** an approval card above the transcript, and a count badge on
  sidebar rows. IPC: `approvals.list`, `approvals.decide`, `approvals.onChanged`.
- **iOS:**
  - `GET /api/approvals?sessionId=` and `POST /api/approvals/:id`
    (`{optionId, message?}`). A request that was already answered returns 409.
  - An `approval` push on the session's WebSocket.
  - `pendingApprovals` on each `/api/sessions` row.

## Command policy

### Where rules live

| Scope | File |
|---|---|
| Global | `~/.agentkeeper/policy.json` |
| Project | `<project>/.agentkeeper/policy.json` |
| Role | the `policy` list in the role file's frontmatter |

The project file is read from the registered project path, not from the
worktree. An agent can't loosen its own rules by editing its worktree copy.

Edit rules in Settings → Command policy, or in a role's editor. The approval
card's "Always allow" button adds a project rule for the command's first
words, after you confirm. Running sessions pick up saved rules on their next
request. It isn't offered for compound commands or ones run under `sudo`,
`env`, a shell, or another wrapper. It refuses to write to a policy file that
has errors, so it can't drop the rules that failed to parse.

### Format

```json
{
  "rules": [
    {
      "pattern": ["git", "push", ["--force", "-f"]],
      "decision": "forbidden",
      "justification": "Never rewrite remote history",
      "match": ["git push --force origin main"],
      "notMatch": ["git push origin main"]
    },
    { "pattern": ["pnpm", ["test", "lint"]], "decision": "allow" }
  ]
}
```

- Each `pattern` entry matches one argv word, in order, as a prefix. An array
  entry lists alternatives for that position. The program is matched by
  basename, so `/usr/bin/git` counts as `git`.
- `decision` is one of:
  - `allow`: approved without asking.
  - `prompt`: always asks, even after "allow for this session".
  - `forbidden`: denied, and the justification is sent to the agent.
- `match` and `notMatch` are example commands checked when the rule loads. A
  rule that fails its own examples is reported and skipped.

### Evaluation

Commands are split into the simple commands they run, so a rule sees each
part. The split covers:

- control operators: `&&`, `||`, `;`, `|`, `&`;
- subshells;
- redirections;
- `VAR=value` prefixes;
- the wrappers `sudo`, `doas`, `env`, `command`, `nohup`, `time` and `exec`;
- the bodies of `sh -c` and `bash -c`.

Precedence, in order:

1. A forbidden rule matching any part wins, from any scope. Narrower scopes
   can tighten a policy but never loosen a forbidden rule.
2. Otherwise a `prompt` rule matching any part makes the request ask.
3. A command is allowed only when every part matches an `allow` rule. A
   command that uses command or process substitution is never allowed
   automatically.
4. Between matching `allow` and `prompt` rules, the narrower scope wins
   (role, then project, then global), then the longer pattern, then the
   stricter decision.

When no rule matches, the harness behaves as it normally would.

### What each harness guarantees

`capabilities.commandPolicy` reports this, and the settings page shows it per
harness.

| Harness | Level | Meaning |
|---|---|---|
| Claude Code | `enforced` | Forbidden rules compile to `Bash(<prefix>:*)` entries in `disallowedTools`. The CLI enforces them even under `bypassPermissions`. In asking modes, the broker also applies the full policy. |
| Cursor, Grok, OpenCode | `when-asked` | The broker applies the policy to every permission request the harness sends. In modes where the harness doesn't ask, rules are not enforced. |
| Codex | `when-asked` with the app-server flag, otherwise none | With the flag, the broker applies the policy to every approval request. Full access never asks, and Codex reads execpolicy rules only from its config folders, so forbidden rules aren't enforced there without writing into `~/.codex` or the repository. |

Known gaps for Claude in full access:

- Native prefix rules don't see through every wrapper the broker's parser
  does, for example `sudo`, `sh -c` bodies, or an absolute program path like
  `/bin/rm`. Those forms rely on Claude's own matching.
- `disallowedTools` is fixed when the agent starts, so a forbidden rule added
  mid-session reaches full-access Claude at its next start. In asking modes the
  broker rereads the policy on every request, so new rules apply right away.

The broker's parser checks every command it can find: `&&`/`;`/`|` parts,
`sh -c` and `eval` bodies, `$(…)`, backticks and `<(…)`, after stripping shell
keywords, `VAR=` assignments and wrappers such as `sudo`, `env`, `timeout`,
`nice` and `xargs`. A command with substitutions, or one that pipes into a
shell, is never auto-allowed and never covered by "Allow for this session".
