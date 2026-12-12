# Continue a conversation across harnesses

Planning only · Baseline `aa53702` including desktop solo switching from `6c5e245` (#154)

## User outcome

When Claude Opus reaches a five-hour or weekly limit, the user can choose Codex and an available model such as Astra from the same conversation. The interrupted work resumes ahead of queued instructions. Returning to Claude later includes the intervening Codex conversation. Preserve the session URL, title, project, branch, worktree including uncommitted changes, work-item links, prior messages and usage attribution. Never change unrelated sessions or switch providers automatically.

Use the installed harness registry and live model catalogs. Today there are five harnesses and 20 directed cross-harness pairs. Treat model names in this example as illustrative. Availability, authentication and quota are distinct checks. An installed CLI can still reject its first turn.

## What is already shipped

| Area | Evidence in apps/desktop/src | Consequence |
| --- | --- | --- |
| Desktop solo picker | renderer/src/views/LiveSessionView.vue, components/ExecutionTargetPicker.vue under renderer/src, shared/ipc-contract.ts | Idle, suspended, inactive and error states allow selection. The picker warns about text sharing and immediate continuation. The usage banner has retry controls but no direct switch action. |
| Target and history | main/agent.ts setModel, main/session-registry.ts changeSoloTarget, main/session-transfer.ts, shared/transcript-history.ts | Solo session and agent rows change together. Native IDs stay with their originating harness. The first real input receives the original request and recent visible text. Native logs stay external. Rewrites are disabled after transfer. |
| Quota recovery | main/agent.ts takeReplay and scheduledReconnect, main/usage-limit-holds.ts | Holds are in memory. An unstarted turn is replayed, a progressed turn gets a continuation. Queue entries are tracked separately. |
| Agencies | main/orchestrator.ts, main/harness/*.ts | Both UI and backend reject live agency target changes. Roles can pin harnesses. Only Claude Code and OpenCode currently advertise agency support. |
| Companion | main/mobile-server.ts and iOS SessionDetailView.swift | Mobile reads linked history and shows harness/model details. It needs a live switch command and updated state for parity. |

## Decisions to settle before implementation

1. **Agency semantics.** Recommend a session-scoped override for the selected role instance when the destination supports coordination. For other destinations, offer an explicit “Pause team and continue solo” mode in the same session. Show which agent's history and held turn will move. Preserve the other agents, inboxes and timers in a paused state. Require a deliberate resume-team action after the solo turn settles, with a visible handback of the solo progress. Never execute both modes concurrently or silently grant agency permissions. If full team operation on every harness is required, first implement and verify MCP routing and tool restrictions for Codex, Cursor and Grok. Solo continuation does not satisfy full team parity.
2. **Scope of a session.** Include general chats, projects, worktrees, linked work items, resumed sessions and agencies. A draft simply selects its initial target. Inventory viewer-only and completed records before changing their lifecycle. Offer an explicit reopen/adopt action where ownership and workspace can be established. Keep the source log intact. Never silently rerun a completed job or resurrect a deleted session.
3. **Clients.** Recommend desktop first and paired iOS parity through the same backend. Confirm whether the companion is in the first release. Preserve existing mobile clients.
4. **Data sharing.** Keep switching user-initiated. Explain the destination, context, attachment handling and effective permissions before sending. Require an explicit choice for unsupported plan mode, broader access, missing context or unsupported pending attachments. Default to staying paused when uncertain.

## Investigate before changing production code

Run baseline tests in the Electron test harness and record existing failures. Use disposable worktrees, synthetic transcripts and fake clocks. Record session/agent IDs, target revisions, native IDs, queue IDs, event order and attempt counts without logging prompts. Reproduce each suspected failure before choosing a fix.

| Priority | Failure to exercise | Required result |
| --- | --- | --- |
| P0 | Exhaust quota before native init. The hold path currently requires sdkSessionId. Repeat before any output and after a tool writes a file. | The original request remains recoverable even without a native ID. Continue from visible progress after a write. Never blindly repeat a side effect. |
| P0 | Accept a target, then fail spawning, signing in, loading history or sending the first turn. continueNow removes the hold before resume and scheduledReconnect catches startup errors. | No false success or lost replay. Preserve the queue and offer retry, another target or return to the source when safe. A second quota failure shows the destination's reset. |
| P0 | Race switch with reset timer, retry, Send, Stop, deletion, reconnect, another window or mobile switch. Include two model picks on the same native thread. | One operation owns delivery. Stale actions receive current state. Late events from the old process cannot change the new target or drain messages. |
| P0 | Quit after hold, after target commit, after native init but before first input, and after dispatch before acknowledgement. | Recover pending work and context once. If delivery is ambiguous, show the last known progress and ask before retrying. A native ID alone does not prove receipt. |
| P0 | Switch from planning/read-only to a target with incompatible modes. Exercise search results as well as harness tabs. | Display actual resolved access before committing. No implicit permission escalation or automatic execution of a planning request. |
| P1 | Delete or corrupt an old log, remove the source CLI, use repeated native IDs across adapters, or return A → B → A. | Surface missing segments, keep readable history ordered and attributed, avoid recursive prefixes and stale native resumes. Preserve user-authored text resembling a history marker. |
| P1 | Use long escaped text, mixed content, images, slash commands, provider-specific tools and side conversations. | Bound the serialized context, exclude hidden material, avoid forwarding prepared provider commands as new instructions, and handle unsupported payloads visibly. |
| P1 | Pause a team with two held agents, outstanding approvals, routed messages or background tools. Restart the app and resume. | Preserve role identities, restrictions, routing, held order and restart settings. No concurrent workspace writes from paused workers. |

## Proposed implementation sequence

### 1. Establish the contract and regression suite

Extend the existing agent-queue, usage-limit-holds, session-harness-affinity, transcript-history and DB session-transfer tests. Use adapter fakes with distinct thread IDs, delayed init, failed first input and next-step versus next-turn delivery. Capture the baseline happy paths before adding the failure cases above. Inspect each adapter's actual acknowledgement and transcript behavior. Document where delivery cannot be proven.

Keep the existing setModel entry point compatible. Share one eligibility and target-resolution path between desktop IPC and the paired mobile server. Include expected session/agent revision, resolved model, effort, permission mode, capabilities and whether selecting will send immediately. Revalidate in main after async discovery. Distinguish unavailable, authentication required, invalid model, incompatible policy, busy, stale selection and recoverable launch failure.

### 2. Make quota recovery reliable

- Serialize competing actions per affected agent and coordinate team-wide pauses at session level. Avoid holding a lock during slow catalog discovery. Claim the current revision and hold before dispatch. Cancel the old timer only when its work has a new owner.
- Reuse the existing transaction and queue where practical. Audit what can be reconstructed after restart. Persist the minimum missing recovery state, including the source segment, chosen target, replay or continuation reference, queue order, and first-input delivery state. Keep credentials, runtime callbacks and private tool output out of storage. Rebuild runtime dependencies on resume. Follow the existing migration and fixture process if schema changes are needed.
- Separate selection, dispatch and confirmed progress. Idle selection waits for real input. A held selection starts immediately. On definite pre-dispatch failure retain retryable work. On possible delivery never automatically issue the request again. Release queued messages in order according to the destination's delivery semantics only after the interrupted work is safely underway.
- Keep the workspace unchanged. Construct context once from the original request and recent visible user/assistant text. Preserve the documented 3,000 and 24,000 character budgets, test escaping and truncation, and avoid duplicating the pending request. Keep history as user-level context. Track the handoff independently of native init. Report partial reads instead of silently continuing without critical history.

### 3. Preserve session knowledge across providers

Keep the native logs and existing recent-text window. Add a local, versioned context record owned by AK and scoped to the session and agent. Use it to prepare the first input on a new harness and to answer later history requests. A switch must work when the outgoing provider is already unavailable.

**Summary and decision log**

- Maintain objective, requirements, decisions with rationale, rejected alternatives, completed work, outstanding tasks, known failures and relevant workspace changes. Link entries to source messages or observable evidence and record which turn the summary covers. Distinguish user requirements from agent proposals and confirmed results from unverified claims.
- Checkpoint completed turns incrementally. Preserve explicit user edits and pins across refreshes. Mark superseded decisions and invalidate affected entries after edits, regeneration or deletion. Record the workspace revision when available and have the incoming agent verify current files.
- Use visible explanations, explicit progress reports and observed outcomes. Exclude private reasoning, opaque provider state and raw tool logs. Keep any generated summary reviewable. Measure cost and latency before selecting refresh frequency. Do not send history to an additional provider for summarization without user choice.
- When refresh fails or quota runs out, use the last good checkpoint plus recent visible messages. Indicate uncovered turns and missing sources. Never block an otherwise valid switch waiting for the outgoing model. For older sessions, reconstruct only what is available and disclose gaps.

**Images and attachments**

- Capture original user attachments locally at input time, independently of native logs and temporary CLI files. Associate each with its source message, agent, filename, media type, size, digest, optional description and pin state. Deduplicate bytes while preserving references. Remove unreferenced copies when their session is deleted. Avoid committing attachments to the worktree.
- Inventory support for each adapter and selected model. Test original image input, local file access, retrieval tools and text-only fallback separately. Claude and Codex readers can recover some historical image blocks. Verify actual bytes before promising recovery. Codex already stages images for CLI input.
- Prioritize the interrupted input, user-pinned references, then recent relevant images within count, byte and context limits. Keep older images available on demand. Preserve captions and source order. Reuse existing descriptions for text-only targets and indicate when the original was unavailable. Never imply that a description preserves exact visual detail.
- Treat attachments and their descriptions as potentially sensitive. Show the destination and selected items before delivery. Keep excluded items out of retrieval, generated context and subsequent handoffs to that destination. If a required image cannot be delivered, let the user choose another target, adjust the selection or explicitly proceed with reduced context.

**Retrieval and context budget**

Offer read-only, session-scoped operations for summary, decisions, progress, history search, attachment listing and fetching by opaque ID. Use MCP where supported. Otherwise include selected material directly and offer manual retrieval through AK. Enforce session, agent and sharing scope in main on every request, including after a switch. Bound result sizes, reject arbitrary paths and treat retrieved content as untrusted context.

Reserve space for the actual request and model output first. Budget summary, pinned material, recent messages and images together against the destination's limits. Keep the current text limits as ceilings for their respective sections. Deduplicate overlapping content and prior handoffs. Show omissions and let users adjust the selection. Keep the preview and dispatched payload on the same revision to avoid sharing newly added content unexpectedly.

### 4. Make switching discoverable

Add “Switch harness” beside the usage reset and retry controls. Open the existing picker for the affected agent. Show destination model, permission changes, context limits and “Switch and continue” for held work. Keep draft selection and ordinary between-turn changes lightweight. Explain disabled states during active work, approvals and reconnects. Allow Stop followed by switching once the process settles. Preserve drafts and queued edits. Show the switch boundary, harness attribution, partial history and actionable failures after reload. Refresh model, effort, permissions, commands, usage and cost displays without rewriting past attribution.

Add a Session Context panel for inspecting sources, editing the summary, refreshing it, pinning requirements and previewing images. Show last refresh, stale entries and missing items. The switch preview identifies the destination, included context, excluded items, approximate size and any loss of capability. Cancelling preserves the hold and queue. Confirming a held transfer continues immediately without a second send.

### 5. Extend coverage beyond solo sessions

Implement the agreed agency behavior in the orchestrator, including restart parameters, role overrides and recovery after restart. Check capability flags at runtime. Keep role files and global defaults unchanged. Test the transition back to team operation and prevent duplicate delivery to the entry agent. Implement explicit adoption/reopening for eligible historical conversations identified in the inventory.

Expose the same operation through the authenticated paired mobile API, including conflict results and status broadcasts. Update the iOS model panel and usage-limit controls. Refresh detail, commands, queue and holds on reconnect. Hide unsupported actions against older desktop versions.

## Context acceptance scenarios

| Scenario | Pass condition |
| --- | --- |
| A decision and a design screenshot precede the recent text window | After switching, the receiving agent can identify the decision, explain its recorded rationale and access the approved original screenshot on a vision-capable target. |
| User corrects an old requirement, then the next refresh fails | The correction survives restart, the old decision stays superseded and stale coverage is visible. No outgoing model call is required to switch. |
| Forty screenshots include duplicates, obsolete designs and a pinned reference | Preview and actual input agree. The pin survives budget pressure or the user sees an explicit conflict. Historical files remain retrievable within scope. |
| Original image missing, corrupted, too large or unsupported | The UI explains the limitation before sending. A text-only target receives only approved descriptions. An image already on the held input is sent once. |
| User excludes an attachment, switches twice or deletes the session | Inspect captured outbound payloads and retrieval responses for leaks. Cross-session, cross-agent, stale process and arbitrary path requests fail. Shared bytes remain only while referenced. |
| Destination lacks MCP or has a small context window | The current request remains intact, omissions are visible and approved context can be supplied directly. No hidden reasoning or nested history appears on return. |

## Verification and release gates

- Run `pnpm --filter desktop test`, `pnpm --filter desktop typecheck` and `pnpm db:check` as applicable. Run the iOS build and tests if the companion changes. Compare failures with baseline.
- Generate all ordered registry pairs in automated tests. Cover idle and held switches, five-hour, weekly and unknown resets, both input delivery styles, repeated switches and same-harness model changes. Include missing credentials, unavailable model, failed switch followed by retry and reset while the picker is open.
- Manually exercise every available adapter as source and destination with a disposable project. Record CLI versions and mark unavailable combinations unverified. Simulate quota failures deterministically without exhausting paid plans.
- Walk through Claude → Codex → Claude with a unique conversation fact, a modified file, an interrupted task and two queued messages. Verify the fact survives, the file change happens once, the queue stays ordered, no new session appears, the original timer stays cancelled and old messages retain their authors after restart. Repeat from a general chat and a linked worktree.
- Verify desktop and mobile agree after simultaneous commands. Exercise both capable and incapable agency destinations under the agreed policy. Confirm no hidden role conversations cross providers.
- Block release on lost input, duplicate automatic dispatch, unintended permissions, stale workers writing to the worktree, or misleading success. Keep prior transcript references readable if new switching controls are disabled. Update README with supported modes, data transfer limits and recovery steps.
