# Renderer — sessions, transcript, composer

350 strings in 27 files. [Back to index](README.md)

## `apps/desktop/src/renderer/src/components/GitChanges.vue` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 160 | template-text | user | Loading… |
| 163 | template-text | user | No changes |
| 171 | template-text | user | Staged ( |
| 199 | template-text | user | Unstaged ( |
| 227 | template-text | user | Untracked ( |

## `apps/desktop/src/renderer/src/components/GitCommitPanel.vue` (13)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 88 | script | user | Commit ${…} failed: ${…} |
| 97 | toast | user | ${…} commit${…} created |
| 149 | template-text | user | Commit with Claude |
| 159 | template-text | user | Analyzing changes… |
| 171 | template-text | user | ← Back |
| 200 | attr:placeholder | user | scope: short description |
| 246 | template-text | user | ← Reset |
| 253 | template-text | user | Commit |
| 254 | template-text | user | group |
| 292 | template-text | user | ← New commit |
| 304 | template-expr | user | Pushing… |
| 304 | template-expr | user | Push |
| 315 | template-expr | user | Pushed ✓ |

## `apps/desktop/src/renderer/src/components/MessageInput.vue` (29)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 112 | script | user | Enter |
| 113 | script | user | ${…}+Enter |
| 113 | script | user | Command |
| 113 | script | user | Control |
| 114 | script | user | Steer message |
| 114 | script | user | Queue message |
| 116 | script | user | Enter |
| 117 | script | user | Mod+Enter |
| 352 | script | user | Message |
| 395 | script | user | pasted-image-${…}.${…} |
| 450 | attr:title | user | Insert suggested reply |
| 458 | template-expr | user | Suggested reply available. Press Tab to insert it. |
| 515 | attr:label | user | Attach files |
| 519 | attr:aria-label | user | Attach files |
| 530 | attr:label | user | Commands and skills |
| 534 | attr:aria-label | user | Browse commands and skills |
| 544 | template-text | user | s |
| 548 | bind:label | user | Stop dictation |
| 548 | bind:label | user | Dictate |
| 549 | bind:rows | user | Hold to talk |
| 556 | bind:aria-label | user | Stop dictation |
| 556 | bind:aria-label | user | Dictate |
| 564 | attr:label | user | Stop agent |
| 568 | attr:aria-label | user | Stop agent |
| 580 | bind:aria-label | user | ${…} (${…}); ${…} instead with ${…} |
| 585 | template-text | user | Send |
| 589 | attr:label | user | Send message |
| 589 | attr:shortcut | user | Enter |
| 593 | attr:aria-label | user | Send message |

## `apps/desktop/src/renderer/src/components/QueuedMessages.vue` (16)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 24 | script | user | Sends after this turn |
| 25 | script | user | The agent |
| 26 | script | user | ${…} sees this at its next step |
| 30 | script | user | Held — goes out with your next message |
| 44 | script | user | That message was delivered before your edit was saved. |
| 100 | attr:aria-label | user | Queued messages |
| 113 | attr:aria-label | user | Edit queued message |
| 124 | template-text | user | · Enter to save, Esc to cancel |
| 132 | attr:title | user | Steer with this message |
| 133 | bind:aria-label | user | Steer with queued message: ${…} |
| 137 | template-text | user | Steer |
| 144 | attr:title | user | Edit queued message |
| 145 | attr:aria-label | user | Edit queued message |
| 154 | attr:title | user | Remove from queue |
| 155 | attr:aria-label | user | Remove from queue |
| 172 | template-text | user | Send now |

## `apps/desktop/src/renderer/src/components/session/ContextPanel.vue` (43)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 45 | script | user | Main · ${…} |
| 45 | script | user | Main |
| 47 | script | user | Agent |
| 72 | script | user | Starting |
| 73 | script | user | Running |
| 74 | script | user | Idle |
| 75 | script | user | Suspended |
| 76 | script | user | Waiting |
| 77 | script | user | Completed |
| 78 | script | user | Inactive |
| 79 | script | user | Error |
| 102 | script | user | Main agent |
| 103 | script | user | Agent |
| 353 | attr:title | user | Expand context panel |
| 372 | template-text | user | Context |
| 377 | attr:title | user | Collapse context panel |
| 389 | template-text | user | Session |
| 425 | template-text | user | Role |
| 433 | template-text | user | Status |
| 449 | template-expr | user | Reconnecting… |
| 449 | template-expr | user | Reconnect MCP |
| 453 | template-text | user | Model |
| 457 | template-text | user | Turns |
| 461 | template-text | user | Tokens |
| 468 | template-text | user | Cost |
| 472 | template-text | user | Started |
| 485 | template-text | user | Work Item |
| 493 | template-text | user | Provider not available |
| 505 | bind:title | user | Priority unknown |
| 515 | template-text | user | Epic |
| 522 | template-text | user | Sprint |
| 526 | template-text | user | Points |
| 539 | template-text | user | Plan |
| 593 | template-expr | user | Resuming… |
| 593 | template-expr | user | Resume plan |
| 599 | template-text | user | Progress |
| 621 | template-expr | user | Push approved |
| 621 | template-expr | user | Changes requested |
| 621 | template-text | user | for |
| 631 | template-text | user | Branch |
| 650 | template-text | user | Files Changed |
| 671 | template-text | user | Loading… |
| 674 | template-text | user | No changes detected |

## `apps/desktop/src/renderer/src/components/session/SessionContextDialog.vue` (43)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 21 | script | user | Image missing or damaged. Deselect it before continuing. |
| 79 | template-expr | user | Switch to  |
| 79 | template-expr | user | Session context |
| 81 | template-expr | user | Review what the new harness will receive with the next message. |
| 81 | template-expr | user | Keep decisions and references available across harnesses. Changes are stored locally. |
| 86 | template-text | user | Pause the team and continue as |
| 86 | template-text | user | in solo mode. Peer messaging stops until you switch this role to a team harness. |
| 87 | template-text | user | Run |
| 87 | template-text | user | with team coordination. This allows the team to resume. |
| 88 | template-text | user | Permissions · |
| 89 | template-text | user | Switching immediately resumes the interrupted turn with its pending input. |
| 90 | template-text | user | Work continues in this workspace when you send a message. |
| 91 | template-text | user | interrupted images · |
| 91 | template-expr | user | Originals included automatically |
| 91 | template-expr | user | Select each and add a description to continue without originals |
| 93 | template-text | user | transcript segments or attachments unavailable. Review the context before continuing. |
| 96 | template-text | user | Summary and decisions |
| 97 | template-text | user | Use latest excerpts |
| 101 | template-text | user | Review these local excerpts for outdated decisions. Saved edits are kept until you replace them. |
| 102 | template-text | user | Last recorded activity · |
| 106 | template-text | user | Unpin |
| 109 | template-text | user | Find and pin earlier messages |
| 110 | attr:placeholder | user | Search conversation |
| 113 | template-text | user | Pin |
| 117 | template-text | user | Image references · |
| 117 | template-text | user | selected |
| 118 | template-expr | user | Selected originals are attached once. Model support may vary. |
| 118 | template-expr | user | This adapter receives descriptions only. Add a description for each selection. |
| 121 | template-text | user | Preview |
| 124 | template-text | user | · Interrupted input |
| 126 | attr:placeholder | user | Describe this image |
| 131 | template-text | user | Allow supported project harnesses to search this session’s visible chat and retrieve selected images through MCP. |
| 135 | template-text | user | Outgoing history · |
| 135 | template-text | user | characters |
| 139 | template-text | user | Reading conversation… |
| 142 | template-text | user | Reload |
| 143 | template-text | user | Cancel |
| 145 | template-expr | user | Saving… |
| 145 | template-expr | user | Save context |
| 145 | template-expr | user | Continue solo |
| 145 | template-expr | user | Switch role and enable team |
| 145 | template-expr | user | Switch and continue |
| 145 | template-expr | user | Switch harness |

## `apps/desktop/src/renderer/src/components/session/SessionManagerDialog.vue` (23)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 67 | script | user | ${…} ${…} selected |
| 138 | script | user | Unable to delete all selected sessions. |
| 140 | script | user | ${…} deleted before an error occurred. ${…} |
| 154 | template-text | user | Session manager |
| 155 | template-text | user | Select sessions and apply an action to all of them. |
| 161 | attr:placeholder | user | Search sessions |
| 164 | template-text | user | Project |
| 168 | attr:aria-label | user | Filter by project |
| 170 | template-text | user | All projects |
| 178 | template-text | user | Select all shown |
| 190 | template-text | user | Delete |
| 214 | bind:aria-label | user | Select ${…} |
| 220 | template-expr | user | General |
| 232 | template-expr | user | No sessions match your filters. |
| 232 | template-expr | user | No sessions yet. |
| 241 | template-text | user | Delete |
| 242 | template-text | user | This permanently deletes the selected sessions and cannot be undone. |
| 252 | template-text | user | Deleted |
| 252 | template-text | user | of |
| 252 | template-text | user | sessions |
| 262 | template-text | user | Cancel |
| 264 | template-expr | user | Deleting… |
| 264 | template-expr | user | Delete |

## `apps/desktop/src/renderer/src/components/session/SessionsSidebar.vue` (29)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 413 | attr:title | user | Expand sessions |
| 421 | template-text | user | New session |
| 428 | attr:title | user | Manage sessions |
| 429 | attr:aria-label | user | Manage sessions |
| 497 | bind:aria-label | user | Actions for ${…} |
| 503 | template-text | user | Reveal in Finder |
| 507 | template-text | user | Edit project |
| 511 | template-text | user | Remove local project |
| 518 | bind:aria-label | user | New session in ${…} |
| 519 | bind:title | user | New session in ${…} |
| 545 | bind:aria-label | user | Delete ${…} |
| 546 | bind:title | user | Delete ${…} |
| 557 | template-text | user | Show more |
| 565 | template-text | user | No sessions |
| 583 | template-text | user | Recents |
| 600 | bind:aria-label | user | Delete ${…} |
| 601 | bind:title | user | Delete ${…} |
| 609 | template-text | user | No sessions |
| 628 | template-text | user | Remove local project? |
| 630 | template-text | user | ” will be removed from AgentKeeper. Files in the source folder will not be changed. |
| 634 | template-text | user | Cancel |
| 636 | template-expr | user | Removing… |
| 636 | template-expr | user | Remove project |
| 645 | template-text | user | Delete session? |
| 646 | template-text | user | This will permanently delete “ |
| 647 | template-text | user | ”. This action cannot be undone. |
| 651 | template-text | user | Cancel |
| 653 | template-expr | user | Deleting… |
| 653 | template-expr | user | Delete |

## `apps/desktop/src/renderer/src/components/session/TokenBreakdownPopover.vue` (10)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 71 | attr:title | user | Token cost breakdown |
| 79 | template-text | user | Token Breakdown |
| 81 | template-expr | user |  · estimated |
| 89 | template-text | user | Input |
| 96 | template-text | user | Output |
| 103 | template-text | user | Cache read |
| 110 | template-text | user | Cache write |
| 117 | template-text | user | Total |
| 123 | template-text | user | Per-type data tracked from new turns |
| 130 | template-text | user | Total |

## `apps/desktop/src/renderer/src/components/session/UsageLimitBanner.vue` (15)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 28 | script | user | in ${…}m |
| 30 | script | user | in ${…}h ${…}m |
| 31 | script | user | in ${…}d |
| 35 | script | user | Reset time unknown |
| 36 | script | user | ${…} limit resets |
| 36 | script | user | Resets |
| 42 | script | user | Retry automatically every 15 minutes |
| 43 | script | user | Continue automatically when the limit resets |
| 51 | toast | user | Could not change auto-continue |
| 62 | toast | user | Could not continue the session |
| 75 | template-expr | user | Check interrupted work |
| 75 | template-expr | user | Usage limit reached |
| 86 | template-expr | user | Delivery could not be confirmed. Check for completed work before retrying. |
| 95 | template-text | user | · next try |
| 106 | template-text | user | Continue now |

## `apps/desktop/src/renderer/src/components/SessionControlPicker.vue` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 47 | template-text | user | Default |

## `apps/desktop/src/renderer/src/components/SessionLaunchContext.vue` (13)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 75 | attr:label | user | Project |
| 78 | template-expr | user | Choose project |
| 86 | attr:placeholder | user | Search projects… |
| 93 | template-text | user | No matching projects |
| 96 | template-text | user | New project… |
| 104 | attr:label | user | Branch |
| 107 | template-expr | user | Choose branch |
| 115 | attr:placeholder | user | Search branches… |
| 118 | template-text | user | Loading branches… |
| 122 | template-text | user | current |
| 123 | template-text | user | worktree |
| 129 | attr:label | user | Run in an isolated git worktree |
| 132 | template-text | user | Worktree |

## `apps/desktop/src/renderer/src/components/SessionListItem.vue` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 73 | attr:title | user | Has unsent message |
| 84 | attr:title | user | Dismiss |
| 102 | template-text | user | msg |

## `apps/desktop/src/renderer/src/components/TerminalPanel.vue` (6)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 47 | script | user | Terminal |
| 48 | script | user | Terminal |
| 154 | attr:title | user | Close tab (kills shell) |
| 162 | attr:title | user | New terminal tab (⌘T) |
| 172 | attr:title | user | Kill & restart active tab |
| 179 | attr:title | user | Close panel (terminals keep running) |

## `apps/desktop/src/renderer/src/components/transcript/ActivityGroup.vue` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 22 | script | user | Sub-agent activity |
| 22 | script | user | System activity |
| 38 | template-text | user | failed |

## `apps/desktop/src/renderer/src/components/transcript/CodeBlock.vue` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 26 | bind:aria-label | user | Copied |
| 26 | bind:aria-label | user | Copy code |

## `apps/desktop/src/renderer/src/components/transcript/ImageBlock.vue` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 29 | attr:alt | user | Attached image |

## `apps/desktop/src/renderer/src/components/transcript/ThinkingBlock.vue` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 21 | script | user | Thinking… |
| 22 | script | user | Thought for ${…} |
| 22 | script | user | Thought |

## `apps/desktop/src/renderer/src/components/transcript/ToolActivityRow.vue` (12)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 32 | script | user | Running… |
| 33 | script | user | No result |
| 34 | script | user | Success |
| 34 | script | user | Exit code ${…} |
| 35 | script | user | Failed |
| 35 | script | user | Success |
| 98 | template-expr | user | exit ${…} |
| 132 | template-text | user | Show all |
| 132 | template-text | user | characters |
| 137 | template-text | user | · No output |
| 146 | template-expr | user | Copied |
| 146 | template-expr | user | Copy output |

## `apps/desktop/src/renderer/src/components/transcript/ToolResultBlock.vue` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 45 | template-expr | user | Tool error |
| 45 | template-expr | user | Result |

## `apps/desktop/src/renderer/src/components/transcript/Transcript.vue` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 58 | prop:label | user | Image |

## `apps/desktop/src/renderer/src/components/transcript/TranscriptEvent.vue` (12)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 73 | script | user | Claude |
| 192 | script | user | pasted-image-${…}.${…} |
| 219 | template-text | user | Interrupted |
| 249 | template-text | user | delegated task |
| 311 | template-text | user | sub-agent |
| 320 | template-text | user | Read aloud |
| 325 | attr:title | user | Edit message |
| 336 | attr:title | user | Regenerate response |
| 362 | attr:title | user | Remove image |
| 380 | template-text | user | Attach image |
| 386 | template-text | user | Cancel |
| 391 | template-text | user | Send edit |

## `apps/desktop/src/renderer/src/components/transcript/TurnActivityGroup.vue` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 43 | script | user | Working |
| 43 | script | user | Worked |
| 43 | script | user |  for ${…} |
| 98 | template-expr | user | You stopped after ${…} |
| 98 | template-expr | user | You stopped this turn |

## `apps/desktop/src/renderer/src/components/VoiceConversationBar.vue` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 14 | template-expr | user | ● End voice |
| 14 | template-expr | user | Start voice |
| 17 | template-text | user | Auto-send |
| 18 | template-text | user | Read replies |

## `apps/desktop/src/renderer/src/views/LiveSessionView.vue` (44)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 185 | script | user | No repository |
| 224 | script | user | /sessions/${…} |
| 510 | error | user | Source harness is unknown. |
| 532 | script | user | Starting |
| 532 | script | user | Draft |
| 534 | script | user | Starting |
| 535 | script | user | Running |
| 536 | script | user | Idle |
| 537 | script | user | Suspended |
| 538 | script | user | Completed |
| 539 | script | user | Inactive |
| 540 | script | user | Error |
| 635 | prop:label | user | Build |
| 635 | prop:description | user | Work directly on the request. |
| 684 | script ⚠︎ | user | no worktree |
| 867 | template-text | user | Continue conversation |
| 872 | template-text | user | Session context |
| 882 | attr:title | user | Session actions |
| 893 | template-text | user | Interrupt |
| 902 | template-text | user | End session |
| 917 | template-expr | user | Discard draft |
| 917 | template-expr | user | Remove from list |
| 932 | template-text | user | No repository attached |
| 945 | template-text | user | Team paused · Messages go to |
| 945 | template-text | user | working solo on |
| 946 | template-text | user | Choose a team harness |
| 957 | template-text | user | Switch harness |
| 970 | template-expr | user | What can I help with? |
| 970 | template-expr | user | Working in ${…} |
| 972 | template-text | user | Type the first message to start the session. |
| 974 | template-text | user | Change context from the badge above. |
| 1024 | template-text | user | new |
| 1055 | bind:placeholder | user | Starting… |
| 1056 | bind:placeholder | user | Type the first message to start the session… |
| 1058 | bind:placeholder | user | Waiting for session to start… |
| 1060 | bind:placeholder | user | Session ended |
| 1062 | bind:placeholder | user | Send a message to continue, or end the session |
| 1102 | template-text | user | agencies unsupported on |
| 1119 | attr:label | user | Permission policy |
| 1130 | attr:label | user | Interaction mode |
| 1154 | template-text | user | Session not found. |
| 1170 | template-text | user | Dismiss |
| 1186 | template-text | user | removed. |
| 1191 | template-text | user | Undo |

## `apps/desktop/src/renderer/src/views/SessionsWelcome.vue` (8)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 17 | script | user | ${…} running |
| 18 | script | user | ${…} blocked |
| 19 | script | user | ${…} idle |
| 20 | script | user | No active sessions |
| 38 | template-text | user | Welcome to AgentKeeper |
| 39 | template-text | user | Pick a session from the list to continue, or start a new one. |
| 46 | template-text | user | New session |
| 54 | template-text | user | Usage |

## `apps/desktop/src/renderer/src/views/SessionsWorkspace.vue` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 172 | template-text | user | Loading session… |
| 178 | template-text | user | Preparing draft… |
| 186 | template-text | user | Session not found. |
| 187 | template-text | user | Back to Sessions |
