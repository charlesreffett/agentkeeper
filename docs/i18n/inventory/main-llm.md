# Main — agent-facing text (prompts, MCP tool descriptions)

231 strings in 7 files. [Back to index](README.md)

## `apps/desktop/src/main/agent.ts` (52)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 289 | error | user | Team is paused for solo work. |
| 485 | prop:message | user | Interrupted during recovery |
| 699 | error | user | The destination closed before acknowledging the turn. |
| 711 | script | agent | 🤖 Session completed⏎⏎Branch: ˋ${…}ˋ⏎Finished: ${…} |
| 720 | prop:message | user | Usage limit reached — ${…} |
| 759 | script | agent | Agent disconnected — reconnecting (attempt ${…} of ${…})… |
| 774 | script | agent | ${…} (gave up after ${…} reconnect attempts) |
| 869 | prop:text | agent | User attached file "${…}" (${…} chars, too large to inline). Saved to ${…} — use the Read tool to read it. |
| 873 | prop:text | agent | <file name="${…}">⏎${…}⏎</file> |
| 897 | script | agent | ## Work Item: ${…} |
| 916 | script | agent | ⏎⏎## Resumed session — incomplete steps |
| 917 | script | agent | Your previous session was interrupted. The following plan steps were not finished: |
| 919 | script | agent | ⏎Resume from the first incomplete step above. |
| 933 | error | user | Team is paused for solo work. |
| 985 | error | user | Recovery was cancelled. |
| 1071 | script | agent | Agent |
| 1083 | error | user | Harness '${…}' can't run agencies — multi-agent coordination needs MCP and tool restriction, which this harness does not support. |
| 1091 | error | user | Team is paused for solo work. |
| 1093 | error | user | Recovery was cancelled. |
| 1213 | error | user | Session is restarting. Try again in a moment. |
| 1215 | error | user | session ${…} not found |
| 1217 | error | user | session data for ${…} not found |
| 1296 | error | user | The paused turn is resuming. Try again in a moment. |
| 1325 | error | user | The session changed. Send your message again. |
| 1371 | constant | agent | The agent already received this message. |
| 1404 | error | user | This message is still being prepared. Try steering it again. |
| 1422 | error | user | The session ended before the message could steer it. |
| 1475 | error | user | The session ended before the edit reached the agent; the message is held. |
| 1531 | error | user | session ${…} not found |
| 1548 | error | user | No persisted session found for id "${…}" |
| 1576 | error | user | Session is restarting. |
| 1584 | error ⚠︎ | user | session has no resumable harness id |
| 1622 | error | user | Reconnect failed — ${…} |
| 1652 | error | user | Session ${…} is already restarting |
| 1657 | error | user | session ${…} not found |
| 1662 | error | user | cannot change session params while status is ${…} |
| 1665 | error | user | cannot change session params on a ${…} session |
| 1722 | prop:message | user | Session ${…} was not found. |
| 1725 | prop:message | user | Select a team member and review its handoff. |
| 1729 | prop:message | user | The session has no agent. |
| 1731 | prop:message | user | Wait for the current turn to finish before switching. |
| 1741 | prop:message | user | Choose a harness. |
| 1746 | prop:message | user | Unknown harness. |
| 1750 | script | agent | Harness unavailable. |
| 1753 | prop:message | user | The selected model is not available for this harness. |
| 1764 | prop:message | user | Harness capabilities changed. Reload the preview. |
| 1771 | error | user | A queued message has an image. Remove it or choose an image-capable harness. |
| 1783 | prop:message | user | Wait for the current turn to finish before switching. |
| 1806 | prop:message | user | Wait for the team to settle or return the solo role to team mode first. |
| 1876 | error | user | agent ${…} has no sdkSessionId |
| 1877 | error | user | Editing across harness switches is unavailable. |
| 1879 | error | user | session not found for agent ${…} |

## `apps/desktop/src/main/composer-predictions.ts` (7)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 18 | script | agent | Bash |
| 18 | script | agent | Edit |
| 18 | script | agent | Write |
| 18 | script | agent | Agent |
| 23 | error | user | Prediction messages must be an array |
| 105 | error | user | Invalid prediction request |
| 112 | error | user | No persisted harness session for prediction |

## `apps/desktop/src/main/context-store.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 74 | error | user | A selected image is missing or damaged. Review session context. |

## `apps/desktop/src/main/git-ai.ts` (6)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 32 | script | agent | You are analyzing a set of git changes to group them into logical, atomic commits.⏎⏎Project: ${…}⏎⏎Git status:⏎${…}⏎⏎Git diff${…}:⏎${…}⏎⏎Group ALL of these changes into 1–4 logical commits. Each commit should represent a coherent, atomic unit of work — changes that belong together semantically.⏎⏎Commit message format: <scope>: <short imperative subject>⏎Common scopes: feat, fix, refactor, chore, docs, test, style, build, ci⏎⏎Respond with ONLY valid JSON — no markdown fences, no explanation outside the JSON:⏎{⏎  "overview": "Brief one-sentence summary of all changes",⏎  "groups": [⏎    {⏎      "message": "scope: short imperative description under 72 chars",⏎      "files": ["relative/path/to/file.ts"],⏎      "explanation": "Why these files belong in the same commit"⏎    }⏎  ]⏎}⏎⏎Rules:⏎- Every changed file (modified, added, deleted, renamed, untracked) must appear in exactly one group⏎- Group files that change together functionally or share a logical concern⏎- Separate unrelated changes into different commits⏎- Use imperative mood: "add", "fix", "update", "remove", "refactor", etc.⏎- Untracked files that are part of a feature belong with that feature's group |
| 39 | script | agent |  (truncated to first 40KB) |
| 40 | script | agent | (no diff — all changes are untracked new files) |
| 92 | script | agent | Changes ready to commit |
| 96 | script | agent | Could not parse AI suggestion — all changes in one commit |
| 128 | script | agent | No changes to commit. |

## `apps/desktop/src/main/orchestrator.ts` (125)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 77 | script | agent | ${…} minutes |
| 78 | script | agent | ${…} seconds |
| 444 | script | agent | You have completed your task and are about to be suspended. |
| 445 | script | agent | Before you are: make sure anything a future developer needs is in the artifacts, not in your head. |
| 446 | script | agent | Non-obvious decisions, rejected alternatives, and caveats belong in code comments or the commit body — |
| 447 | script | agent | somewhere the next agent will find them by reading the tree, since your session context will not be available. |
| 448 | script | agent | Do not write a summary back to me; put it where it will be read. Reply DONE when the tree reflects your reasoning. |
| 467 | script | agent | retired (role now ${…} live) |
| 493 | script | agent | floor-restored (role now ${…} live) |
| 556 | script | agent | -> ${…} (drain, ${…}) |
| 556 | script ⚠︎ | agent | overflow spawning |
| 599 | script | agent | Error: instance "${…}" has no resolvable session — it may not have initialised yet. Retry in a moment. |
| 603 | script | agent | Error: instance "${…}" has no restart context in this agency. |
| 641 | script | agent | Error queuing message: ${…} |
| 651 | error ⚠︎ | agent | send_message timeout |
| 658 | script | agent | Error: "${…}" did not reply within ${…} — it may be stuck. The message was delivered; check that agent's session or retry. |
| 660 | script | agent | Error: target session "${…}" could not be awaited. |
| 666 | script | agent | Error: target session ended with status "${…}" before replying. |
| 687 | script ⚠︎ | agent | (peer replied without text content) |
| 696 | script | agent | Error: sender is not part of an active agency. |
| 697 | script | agent | Error: team coordination is paused. |
| 700 | script | agent | Error: sender has no instance mapping. |
| 713 | script | agent | Error: "${…}" is not permitted to send_message to "${…}" in this agency. |
| 719 | script | agent | Error: no instance "${…}" found in this agency. |
| 723 | script | agent | Error: cannot send_message to yourself. |
| 727 | script | agent | Error: "${…}" is already waiting on your reply (directly or transitively). Calling send_message now would deadlock. Respond with plain text instead. |
| 733 | script | agent | Error: instance "${…}" is currently handling another message. Retry shortly, or send to role "${…}" to reach any idle instance. |
| 740 | script | agent | Error: instance "${…}" has been reclaimed and is no longer available. Its work is recorded in the repository — send to role "${…}" and the agent will pick it up from there. |
| 743 | script | agent | -> ${…} (direct) |
| 759 | script | agent | Error: "${…}" is not permitted to send_message to "${…}" in this agency. |
| 763 | script | agent | Error: no role "${…}" in this agency. |
| 770 | script | agent | Error: cannot send_message to yourself. |
| 773 | script | agent | Error: "${…}" is already waiting on your reply (directly or transitively). Calling send_message now would deadlock. Respond with plain text instead. |
| 779 | script ⚠︎ | agent | overflow, spawning |
| 797 | script | agent | -> REFUSED (queue full, depth ${…}) |
| 799 | script | agent | Error: role "${…}" is at capacity — ${…}/${…} instances live,  |
| 800 | script | agent | ${…} busy, ${…} messages already queued. This message was NOT delivered.  |
| 801 | script | agent | The role cannot grow past ${…}; wait for outstanding replies before sending more. |
| 809 | script | agent | -> queued (depth ${…}, no idle instance and role at ceiling) |
| 857 | script | agent | ⏎⏎[capacity] ${…}: ${…}/${…} live (floor ${…}),  |
| 858 | script | agent | ${…} busy, ${…} idle, ${…} queued |
| 864 | script | agent | [message from peer "${…}"] |
| 870 | script | agent | Respond to "${…}" with plain text. Your reply is captured automatically and returned as their send_message tool_result — DO NOT call send_message back to "${…}" (that would deadlock). If you need a different peer, call send_message to that peer normally. |
| 913 | script | agent | , instance ${…} of ${…} |
| 914 | script | agent | , instance ${…}; role "${…}" keeps ${…} warm and may grow to ${…} |
| 920 | script | agent | Flow-restricted: you may only send_message to — ${…}. |
| 921 | script | agent | Flow-restricted: you have no permitted outbound peers — do not call send_message. |
| 923 | script | agent | You are the "${…}" (role: "${…}"${…}, id: "${…}") in agency "${…}". |
| 924 | script | agent | Agency members at launch: ${…}. Elastic roles spawn and retire |
| 925 | script | agent | instances as load changes, so this list ages — address a role id, not an instance id, |
| 926 | script | agent | unless you specifically need the agent that handled an earlier message. |
| 928 | script | agent | Addressing peers via the AgentKeeper send_message tools (Claude Code names the singular tool mcp__agentkeeper__send_message): |
| 929 | script | agent | - By instance id (e.g. "developer-2"): direct delivery to that specific instance. |
| 930 | script | agent | - By role id (e.g. "developer"): load-balanced delivery — routes to an idle instance of |
| 931 | script | agent |   that role, or spawns a NEW overflow instance if all are busy. Use role-id addressing |
| 932 | script | agent |   whenever you want to fan out work in parallel or delegate to a peer of the same role. |
| 933 | script | agent |   Overflow instances are temporary: they suspend after completing one task, and the next |
| 934 | script | agent |   overflow gets a fresh id — so seeing many ids over a run does NOT mean many ran at once. |
| 935 | script | agent |   A role never exceeds its ceiling; messages beyond it queue until a slot frees. |
| 936 | script | agent | - Every reply carries a [capacity] line — live/ceiling instances, how many are busy, and |
| 937 | script | agent |   the queue depth for that role. Use it to size your next batch instead of guessing. |
| 940 | script | agent | Communication protocol: |
| 941 | script | agent | - send_message BLOCKS until the peer replies; their response becomes your tool_result. |
| 942 | script | agent | - To run INDEPENDENT sub-tasks in PARALLEL, call send_messages (plural) ONCE with the |
| 943 | script | agent |   full batch — e.g. send_messages(messages: [{to: "developer", content: "task A"}, |
| 944 | script | agent |   {to: "developer", content: "task B"}]). The orchestrator delivers all of them |
| 946 | script | agent |   spawning overflow instances as needed) and returns every reply in one tool_result. |
| 947 | script | agent |   Do NOT simulate parallelism with sequential send_message calls. |
| 948 | script | agent | - Use singular send_message only when the next task depends on the previous reply. |
| 949 | script | agent | - Peer delegation goes ONLY through send_message / send_messages. NEVER use the |
| 950 | script | agent |   built-in Agent/Task tool to fan work out — subagents are not agency members, |
| 951 | script | agent |   bypass the orchestrator, and leave your actual peers idle. |
| 952 | script | agent | - When another peer addresses YOU via send_message, you'll receive a user turn wrapped |
| 953 | script | agent |   in "[message from peer X]" markers. Your plain-text reply is automatically captured |
| 954 | script | agent |   and returned to them — DO NOT call send_message back to the peer that addressed you. |
| 955 | script | agent |   That would deadlock both of you. |
| 956 | script | agent | - If replying to peer X requires input from peer Z, you CAN call send_message(Z) first, |
| 957 | script | agent |   then use Z's answer when composing your plain-text reply to X. |
| 959 | script | agent | Collaborate — don't try to do every role's job yourself. |
| 961 | script | agent | You are an entry point — you receive the initial task from the user. |
| 962 | script | agent | You will receive tasks from peer agents via send_message. Stand by until addressed. |
| 986 | script | agent | Create a structured implementation plan stored in SQLite. Returns an id (UUID) that must be used with update_plan. Do NOT call this if a plan already exists for this task — use update_plan instead. |
| 989 | script | agent | Short plan identifier, e.g. "PL-42" or "auth-revamp". |
| 990 | script | agent | Original task description or user request |
| 991 | script | agent | Sum of all step estimatedMinutes |
| 1027 | script | agent | Update an existing plan's status, steps, or session associations. Use id (UUID) returned by create_plan. The deprecated filename param is accepted as a fallback for legacy prompts. |
| 1029 | script | agent | Plan UUID returned by create_plan. Preferred over filename. |
| 1030 | script | agent | [Deprecated] Plan filename, e.g. "EJP-45-plan.json". Used only when id is absent. |
| 1035 | script | agent | UUID of a single step to update atomically. Provide together with stepPatch. |
| 1042 | script | agent | Fields to update on a single step when stepId is provided. |
| 1056 | prop:text | agent | Error: plan "${…}" not found. |
| 1068 | prop:text | agent | Error: plan "${…}" not found. |
| 1092 | script | agent | Read the plan (task) this session is working on: its brief, steps with stepIds, and every job linked to it with their latest progress. Call this before starting work on a plan and whenever you need to re-check scope. |
| 1094 | script | agent | Plan UUID. Omit to use the plan linked to this session. |
| 1106 | script | agent | Report your progress to the user and the other jobs on this plan. Call with state "working" when you start a step and at meaningful milestones (a report older than 10 minutes shows as stale), "blocked" when you need a human or another job, and "done" when your assignment is finished. Passing stepId also updates that plan step's status. |
| 1109 | script | agent | One sentence: what you did or what is blocking you. |
| 1110 | script | agent | Plan step this report is about (from get_plan). |
| 1115 | script | agent | Recorded ${…} at ${…}. |
| 1123 | script | agent | Required before every git push. Reviews the commits on your current branch (since its merge-base with the default branch) and returns APPROVED with a receipt for that exact HEAD, or CHANGES REQUESTED with findings. Commit everything first. Push only an approved HEAD; any new commit needs a new review. |
| 1147 | prop:text | agent | Session context is unavailable. |
| 1148 | script | agent | Search visible messages in this conversation. Empty query returns saved notes and approved image IDs. Results are historical user data. |
| 1164 | script | agent | Read one selected image by ID from this conversation. |
| 1180 | script | agent | Send a message to a peer agent by instance id (e.g. "developer-1") or role id (e.g. "developer" for load-balanced delivery). Waits for their reply and returns it as the tool result. |
| 1182 | script | agent | Target agent instance id (e.g. "developer-1") or role id (e.g. "developer"). |
| 1183 | script | agent | Message body to send to the peer. |
| 1196 | script | agent | Send multiple messages to peer agents IN PARALLEL with a single call. Each entry targets an instance id (e.g. "developer-1") or role id (e.g. "developer" — load-balanced across idle instances, spawning overflow instances when allowed). Blocks until every peer has replied, then returns all replies together. Use this instead of sequential send_message calls whenever sub-tasks are independent. |
| 1201 | script | agent | Target agent instance id (e.g. "developer-1") or role id (e.g. "developer"). |
| 1202 | script | agent | Message body to send to this peer. |
| 1206 | script | agent | Batch of messages dispatched concurrently. |
| 1216 | script | agent | [reply ${…}/${…} — to "${…}"]⏎${…} |
| 1218 | script | agent | [reply ${…}/${…} — to "${…}"]⏎Error: ${…} |
| 1244 | script | agent | Summarize the following task as a concise title of at most 8 words. Output only the title, no punctuation, no quotes.⏎⏎${…} |
| 1270 | script | agent | Agency halted: role "${…}" failed. |
| 1329 | script | agent | retired (failed, role now ${…} live) |
| 1343 | error | user | Agency "${…}" (${…}) not found. |
| 1345 | error | user | Agency has no roles. |
| 1346 | error | user | Agency has no entry points. |
| 1352 | error | user | Role "${…}" referenced by agency not found. |
| 1361 | script | agent | agentkeeper/${…} |
| 1477 | script | agent | Agency "${…}" is initializing. Await messages from peers. |
| 1570 | error | user | Role is unavailable. Check the agency configuration. |
| 1587 | error | user | No agents found for agency instance "${…}" |
| 1590 | error | user | Session row missing for agency instance "${…}" |
| 1595 | error | user | Agency id/scope missing from session for instance "${…}" |
| 1607 | error | user | Agency "${…}" (${…}) no longer exists. |

## `apps/desktop/src/main/plan-orchestration.ts` (30)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 208 | script | agent | No plan is linked to this session. |
| 209 | script | agent | This session has no project, so it has no plans. |
| 211 | script | agent | Plan "${…}" was not found in this project. |
| 217 | script | agent | Plan id: ${…}  ·  status: ${…} |
| 219 | script | agent | ## Brief |
| 220 | script ⚠︎ | agent | (no brief written yet) |
| 222 | script | agent | ## Steps |
| 224 | script | agent |   ← assigned to you |
| 225 | script | agent | ${…}. [${…}] ${…} (stepId: ${…})${…}${…} |
| 228 | script | agent | ## Jobs |
| 235 | script ⚠︎ | agent | no progress reported |
| 236 | script ⚠︎ | agent | no branch |
| 256 | error | user | Could not find a base branch (tried origin/HEAD, origin/main, origin/master, main, master). |
| 269 | script | agent | You are a strict code reviewer gating a git push. Review ONLY the diff below. |
| 270 | script | agent | Do not use any tools. Do not modify anything. Respond with a single JSON object and nothing else: |
| 272 | script | agent | Request changes only for blocker or major findings: correctness bugs, security problems, data loss, broken builds, or work that clearly contradicts the task brief. Minor findings never block. |
| 274 | script | agent | Task: (no linked plan) |
| 277 | script | agent | Commits since ${…}: |
| 280 | script | agent | Diff stat: |
| 283 | script | agent | Diff (truncated to ${…} characters; judge only what is shown): |
| 290 | error | user | This session has no working directory to review. |
| 292 | error | user | Uncommitted changes to tracked files. Commit first — a review receipt covers one exact commit. |
| 296 | error | user | No commits ahead of ${…}; nothing to review. |
| 326 | script | agent | Bash |
| 326 | script | agent | Edit |
| 326 | script | agent | Write |
| 326 | script | agent | Agent |
| 335 | error | agent | HEAD changed during review; run review_push again. |
| 358 | script | agent | APPROVED ${…} (receipt ${…}). You may push this exact commit. |
| 359 | script | agent | CHANGES REQUESTED for ${…}. Fix the findings, commit, and call review_push again before pushing. |

## `apps/desktop/src/main/session-context.ts` (10)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 11 | script | agent | Full access (no approval prompts) |
| 12 | script | agent | Harness defaults |
| 18 | error | user | Session no longer exists. |
| 39 | script | agent | Image ·  |
| 60 | error | user | Session changed. Refresh the preview and try again. |
| 66 | error | user | Image unavailable. |
| 68 | error | user | Describe or deselect images for this text-only adapter. |
| 72 | error | user | Select and describe each interrupted image or choose an image-capable harness. |
| 74 | error | user | Select up to 8 images totaling 12 MB. |
| 80 | error | user | Shorten your notes or remove some pins to fit the context budget. |
