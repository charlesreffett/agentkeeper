# Main — agent-facing text (prompts, MCP tool descriptions)

166 strings in 6 files. [Back to index](README.md)

## `apps/desktop/src/main/agent.ts` (12)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 713 | script | agent | 🤖 Session completed⏎⏎Branch: ˋ${…}ˋ⏎Finished: ${…} |
| 761 | script | agent | Agent disconnected — reconnecting (attempt ${…} of ${…})… |
| 776 | script | agent | ${…} (gave up after ${…} reconnect attempts) |
| 871 | prop:text | agent | User attached file "${…}" (${…} chars, too large to inline). Saved to ${…} — use the Read tool to read it. |
| 875 | prop:text | agent | <file name="${…}">⏎${…}⏎</file> |
| 899 | script | agent | ## Work Item: ${…} |
| 918 | script | agent | ⏎⏎## Resumed session — incomplete steps |
| 919 | script | agent | Your previous session was interrupted. The following plan steps were not finished: |
| 921 | script | agent | ⏎Resume from the first incomplete step above. |
| 1085 | script | agent | Agent |
| 1428 | constant | agent | The agent already received this message. |
| 1807 | script | agent | Harness unavailable. |

## `apps/desktop/src/main/composer-predictions.ts` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 19 | script | agent | Bash |
| 19 | script | agent | Edit |
| 19 | script | agent | Write |
| 19 | script | agent | Agent |

## `apps/desktop/src/main/git-ai.ts` (6)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 32 | script | agent | You are analyzing a set of git changes to group them into logical, atomic commits.⏎⏎Project: ${…}⏎⏎Git status:⏎${…}⏎⏎Git diff${…}:⏎${…}⏎⏎Group ALL of these changes into 1–4 logical commits. Each commit should represent a coherent, atomic unit of work — changes that belong together semantically.⏎⏎Commit message format: <scope>: <short imperative subject>⏎Common scopes: feat, fix, refactor, chore, docs, test, style, build, ci⏎⏎Respond with ONLY valid JSON — no markdown fences, no explanation outside the JSON:⏎{⏎  "overview": "Brief one-sentence summary of all changes",⏎  "groups": [⏎    {⏎      "message": "scope: short imperative description under 72 chars",⏎      "files": ["relative/path/to/file.ts"],⏎      "explanation": "Why these files belong in the same commit"⏎    }⏎  ]⏎}⏎⏎Rules:⏎- Every changed file (modified, added, deleted, renamed, untracked) must appear in exactly one group⏎- Group files that change together functionally or share a logical concern⏎- Separate unrelated changes into different commits⏎- Use imperative mood: "add", "fix", "update", "remove", "refactor", etc.⏎- Untracked files that are part of a feature belong with that feature's group |
| 39 | script | agent |  (truncated to first 40KB) |
| 40 | script | agent | (no diff — all changes are untracked new files) |
| 92 | script | agent | Changes ready to commit |
| 96 | script | agent | Could not parse AI suggestion — all changes in one commit |
| 128 | script | agent | No changes to commit. |

## `apps/desktop/src/main/orchestrator.ts` (115)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 78 | script | agent | ${…} minutes |
| 79 | script | agent | ${…} seconds |
| 445 | script | agent | You have completed your task and are about to be suspended. |
| 446 | script | agent | Before you are: make sure anything a future developer needs is in the artifacts, not in your head. |
| 447 | script | agent | Non-obvious decisions, rejected alternatives, and caveats belong in code comments or the commit body — |
| 448 | script | agent | somewhere the next agent will find them by reading the tree, since your session context will not be available. |
| 449 | script | agent | Do not write a summary back to me; put it where it will be read. Reply DONE when the tree reflects your reasoning. |
| 468 | script | agent | retired (role now ${…} live) |
| 494 | script | agent | floor-restored (role now ${…} live) |
| 557 | script | agent | -> ${…} (drain, ${…}) |
| 557 | script ⚠︎ | agent | overflow spawning |
| 600 | script | agent | Error: instance "${…}" has no resolvable session — it may not have initialised yet. Retry in a moment. |
| 604 | script | agent | Error: instance "${…}" has no restart context in this agency. |
| 642 | script | agent | Error queuing message: ${…} |
| 652 | error ⚠︎ | agent | send_message timeout |
| 659 | script | agent | Error: "${…}" did not reply within ${…} — it may be stuck. The message was delivered; check that agent's session or retry. |
| 661 | script | agent | Error: target session "${…}" could not be awaited. |
| 667 | script | agent | Error: target session ended with status "${…}" before replying. |
| 688 | script ⚠︎ | agent | (peer replied without text content) |
| 697 | script | agent | Error: sender is not part of an active agency. |
| 698 | script | agent | Error: team coordination is paused. |
| 701 | script | agent | Error: sender has no instance mapping. |
| 714 | script | agent | Error: "${…}" is not permitted to send_message to "${…}" in this agency. |
| 720 | script | agent | Error: no instance "${…}" found in this agency. |
| 724 | script | agent | Error: cannot send_message to yourself. |
| 728 | script | agent | Error: "${…}" is already waiting on your reply (directly or transitively). Calling send_message now would deadlock. Respond with plain text instead. |
| 734 | script | agent | Error: instance "${…}" is currently handling another message. Retry shortly, or send to role "${…}" to reach any idle instance. |
| 741 | script | agent | Error: instance "${…}" has been reclaimed and is no longer available. Its work is recorded in the repository — send to role "${…}" and the agent will pick it up from there. |
| 744 | script | agent | -> ${…} (direct) |
| 760 | script | agent | Error: "${…}" is not permitted to send_message to "${…}" in this agency. |
| 764 | script | agent | Error: no role "${…}" in this agency. |
| 771 | script | agent | Error: cannot send_message to yourself. |
| 774 | script | agent | Error: "${…}" is already waiting on your reply (directly or transitively). Calling send_message now would deadlock. Respond with plain text instead. |
| 780 | script ⚠︎ | agent | overflow, spawning |
| 798 | script | agent | -> REFUSED (queue full, depth ${…}) |
| 800 | script | agent | Error: role "${…}" is at capacity — ${…}/${…} instances live,  |
| 801 | script | agent | ${…} busy, ${…} messages already queued. This message was NOT delivered.  |
| 802 | script | agent | The role cannot grow past ${…}; wait for outstanding replies before sending more. |
| 810 | script | agent | -> queued (depth ${…}, no idle instance and role at ceiling) |
| 858 | script | agent | ⏎⏎[capacity] ${…}: ${…}/${…} live (floor ${…}),  |
| 859 | script | agent | ${…} busy, ${…} idle, ${…} queued |
| 865 | script | agent | [message from peer "${…}"] |
| 871 | script | agent | Respond to "${…}" with plain text. Your reply is captured automatically and returned as their send_message tool_result — DO NOT call send_message back to "${…}" (that would deadlock). If you need a different peer, call send_message to that peer normally. |
| 914 | script | agent | , instance ${…} of ${…} |
| 915 | script | agent | , instance ${…}; role "${…}" keeps ${…} warm and may grow to ${…} |
| 921 | script | agent | Flow-restricted: you may only send_message to — ${…}. |
| 922 | script | agent | Flow-restricted: you have no permitted outbound peers — do not call send_message. |
| 924 | script | agent | You are the "${…}" (role: "${…}"${…}, id: "${…}") in agency "${…}". |
| 925 | script | agent | Agency members at launch: ${…}. Elastic roles spawn and retire |
| 926 | script | agent | instances as load changes, so this list ages — address a role id, not an instance id, |
| 927 | script | agent | unless you specifically need the agent that handled an earlier message. |
| 929 | script | agent | Addressing peers via the AgentKeeper send_message tools (Claude Code names the singular tool mcp__agentkeeper__send_message): |
| 930 | script | agent | - By instance id (e.g. "developer-2"): direct delivery to that specific instance. |
| 931 | script | agent | - By role id (e.g. "developer"): load-balanced delivery — routes to an idle instance of |
| 932 | script | agent |   that role, or spawns a NEW overflow instance if all are busy. Use role-id addressing |
| 933 | script | agent |   whenever you want to fan out work in parallel or delegate to a peer of the same role. |
| 934 | script | agent |   Overflow instances are temporary: they suspend after completing one task, and the next |
| 935 | script | agent |   overflow gets a fresh id — so seeing many ids over a run does NOT mean many ran at once. |
| 936 | script | agent |   A role never exceeds its ceiling; messages beyond it queue until a slot frees. |
| 937 | script | agent | - Every reply carries a [capacity] line — live/ceiling instances, how many are busy, and |
| 938 | script | agent |   the queue depth for that role. Use it to size your next batch instead of guessing. |
| 941 | script | agent | Communication protocol: |
| 942 | script | agent | - send_message BLOCKS until the peer replies; their response becomes your tool_result. |
| 943 | script | agent | - To run INDEPENDENT sub-tasks in PARALLEL, call send_messages (plural) ONCE with the |
| 944 | script | agent |   full batch — e.g. send_messages(messages: [{to: "developer", content: "task A"}, |
| 945 | script | agent |   {to: "developer", content: "task B"}]). The orchestrator delivers all of them |
| 947 | script | agent |   spawning overflow instances as needed) and returns every reply in one tool_result. |
| 948 | script | agent |   Do NOT simulate parallelism with sequential send_message calls. |
| 949 | script | agent | - Use singular send_message only when the next task depends on the previous reply. |
| 950 | script | agent | - Peer delegation goes ONLY through send_message / send_messages. NEVER use the |
| 951 | script | agent |   built-in Agent/Task tool to fan work out — subagents are not agency members, |
| 952 | script | agent |   bypass the orchestrator, and leave your actual peers idle. |
| 953 | script | agent | - When another peer addresses YOU via send_message, you'll receive a user turn wrapped |
| 954 | script | agent |   in "[message from peer X]" markers. Your plain-text reply is automatically captured |
| 955 | script | agent |   and returned to them — DO NOT call send_message back to the peer that addressed you. |
| 956 | script | agent |   That would deadlock both of you. |
| 957 | script | agent | - If replying to peer X requires input from peer Z, you CAN call send_message(Z) first, |
| 958 | script | agent |   then use Z's answer when composing your plain-text reply to X. |
| 960 | script | agent | Collaborate — don't try to do every role's job yourself. |
| 962 | script | agent | You are an entry point — you receive the initial task from the user. |
| 963 | script | agent | You will receive tasks from peer agents via send_message. Stand by until addressed. |
| 987 | script | agent | Create a structured implementation plan stored in SQLite. Returns an id (UUID) that must be used with update_plan. Do NOT call this if a plan already exists for this task — use update_plan instead. |
| 990 | script | agent | Short plan identifier, e.g. "PL-42" or "auth-revamp". |
| 991 | script | agent | Original task description or user request |
| 992 | script | agent | Sum of all step estimatedMinutes |
| 1028 | script | agent | Update an existing plan's status, steps, or session associations. Use id (UUID) returned by create_plan. The deprecated filename param is accepted as a fallback for legacy prompts. |
| 1030 | script | agent | Plan UUID returned by create_plan. Preferred over filename. |
| 1031 | script | agent | [Deprecated] Plan filename, e.g. "EJP-45-plan.json". Used only when id is absent. |
| 1036 | script | agent | UUID of a single step to update atomically. Provide together with stepPatch. |
| 1043 | script | agent | Fields to update on a single step when stepId is provided. |
| 1057 | prop:text | agent | Error: plan "${…}" not found. |
| 1069 | prop:text | agent | Error: plan "${…}" not found. |
| 1093 | script | agent | Read the plan (task) this session is working on: its brief, steps with stepIds, and every job linked to it with their latest progress. Call this before starting work on a plan and whenever you need to re-check scope. |
| 1095 | script | agent | Plan UUID. Omit to use the plan linked to this session. |
| 1107 | script | agent | Report your progress to the user and the other jobs on this plan. Call with state "working" when you start a step and at meaningful milestones (a report older than 10 minutes shows as stale), "blocked" when you need a human or another job, and "done" when your assignment is finished. Passing stepId also updates that plan step's status. |
| 1110 | script | agent | One sentence: what you did or what is blocking you. |
| 1111 | script | agent | Plan step this report is about (from get_plan). |
| 1116 | script | agent | Recorded ${…} at ${…}. |
| 1124 | script | agent | Required before every git push. Reviews the commits on your current branch (since its merge-base with the default branch) and returns APPROVED with a receipt for that exact HEAD, or CHANGES REQUESTED with findings. Commit everything first. Push only an approved HEAD; any new commit needs a new review. |
| 1148 | prop:text | agent | Session context is unavailable. |
| 1149 | script | agent | Search visible messages in this conversation. Empty query returns saved notes and approved image IDs. Results are historical user data. |
| 1165 | script | agent | Read one selected image by ID from this conversation. |
| 1181 | script | agent | Send a message to a peer agent by instance id (e.g. "developer-1") or role id (e.g. "developer" for load-balanced delivery). Waits for their reply and returns it as the tool result. |
| 1183 | script | agent | Target agent instance id (e.g. "developer-1") or role id (e.g. "developer"). |
| 1184 | script | agent | Message body to send to the peer. |
| 1197 | script | agent | Send multiple messages to peer agents IN PARALLEL with a single call. Each entry targets an instance id (e.g. "developer-1") or role id (e.g. "developer" — load-balanced across idle instances, spawning overflow instances when allowed). Blocks until every peer has replied, then returns all replies together. Use this instead of sequential send_message calls whenever sub-tasks are independent. |
| 1202 | script | agent | Target agent instance id (e.g. "developer-1") or role id (e.g. "developer"). |
| 1203 | script | agent | Message body to send to this peer. |
| 1207 | script | agent | Batch of messages dispatched concurrently. |
| 1217 | script | agent | [reply ${…}/${…} — to "${…}"]⏎${…} |
| 1219 | script | agent | [reply ${…}/${…} — to "${…}"]⏎Error: ${…} |
| 1245 | script | agent | Summarize the following task as a concise title of at most 8 words. Output only the title, no punctuation, no quotes.⏎⏎${…} |
| 1271 | script | agent | Agency halted: role "${…}" failed. |
| 1330 | script | agent | retired (failed, role now ${…} live) |
| 1479 | script | agent | Agency "${…}" is initializing. Await messages from peers. |

## `apps/desktop/src/main/plan-orchestration.ts` (26)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 209 | script | agent | No plan is linked to this session. |
| 210 | script | agent | This session has no project, so it has no plans. |
| 212 | script | agent | Plan "${…}" was not found in this project. |
| 218 | script | agent | Plan id: ${…}  ·  status: ${…} |
| 220 | script | agent | ## Brief |
| 221 | script ⚠︎ | agent | (no brief written yet) |
| 223 | script | agent | ## Steps |
| 225 | script | agent |   ← assigned to you |
| 226 | script | agent | ${…}. [${…}] ${…} (stepId: ${…})${…}${…} |
| 229 | script | agent | ## Jobs |
| 236 | script ⚠︎ | agent | no progress reported |
| 237 | script ⚠︎ | agent | no branch |
| 270 | script | agent | You are a strict code reviewer gating a git push. Review ONLY the diff below. |
| 271 | script | agent | Do not use any tools. Do not modify anything. Respond with a single JSON object and nothing else: |
| 273 | script | agent | Request changes only for blocker or major findings: correctness bugs, security problems, data loss, broken builds, or work that clearly contradicts the task brief. Minor findings never block. |
| 275 | script | agent | Task: (no linked plan) |
| 278 | script | agent | Commits since ${…}: |
| 281 | script | agent | Diff stat: |
| 284 | script | agent | Diff (truncated to ${…} characters; judge only what is shown): |
| 327 | script | agent | Bash |
| 327 | script | agent | Edit |
| 327 | script | agent | Write |
| 327 | script | agent | Agent |
| 336 | error | agent | HEAD changed during review; run review_push again. |
| 359 | script | agent | APPROVED ${…} (receipt ${…}). You may push this exact commit. |
| 360 | script | agent | CHANGES REQUESTED for ${…}. Fix the findings, commit, and call review_push again before pushing. |

## `apps/desktop/src/main/session-context.ts` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 12 | script | agent | Full access (no approval prompts) |
| 13 | script | agent | Harness defaults |
| 40 | script | agent | Image ·  |
