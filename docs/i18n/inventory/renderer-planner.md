# Renderer — planner

168 strings in 5 files. [Back to index](README.md)

## `apps/desktop/src/renderer/src/components/planner/NewPlanModal.vue` (16)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 45 | script | user | TASK-${…} |
| 58 | script | agent | Analyze this task and create a detailed implementation plan.⏎Task: ${…} — ${…}${…}⏎⏎A draft plan has been created with id "${…}".⏎Update it by calling the update_plan MCP tool with id "${…}" and the full plan.⏎⏎The plan must have this structure:⏎{⏎  "status": "planned",⏎  "estimatedMinutes": <sum of all step estimatedMinutes>,⏎  "steps": [⏎    {⏎      "title": "concise actionable step title",⏎      "summary": "one-line description of what this step does",⏎      "instructions": "detailed instructions for the agent executing this step",⏎      "filesInScope": ["path/to/relevant/file.ts"],⏎      "model": "default",⏎      "estimatedMinutes": 10,⏎      "agent": "main",⏎      "parallel": false,⏎      "status": "pending"⏎    }⏎  ]⏎}⏎⏎Guidelines:⏎- model: haiku for reads/audits, sonnet for implementation, opus for architecture⏎- agent: explorer \| main \| qa \| doc⏎- parallel: true if the step can safely run concurrently with its neighbours⏎- Aim for 4–8 focused, concrete steps — no filler⏎- Keep externalRef "${…}", title "${…}", workItemId "" |
| 96 | script | user | /planner/${…} |
| 115 | template-text | user | Plan with Claude |
| 116 | template-text | user | Describe what you want to build — Claude will draft a step-by-step plan. |
| 130 | template-text | user | What do you want to build? |
| 137 | attr:placeholder | user | e.g. Add OAuth login with Google |
| 145 | template-text | user | Reference |
| 147 | template-text | user | (optional — auto-generated if blank) |
| 153 | attr:placeholder | user | e.g. AUTH-42 |
| 159 | template-text | user | Description / context |
| 161 | template-text | user | (optional) |
| 167 | attr:placeholder | user | Any additional context, requirements, or constraints Claude should know about… |
| 175 | template-text | user | Cancel |
| 177 | template-expr | user | Creating… |
| 177 | template-expr | user | Plan with Claude |

## `apps/desktop/src/renderer/src/components/planner/PlanBriefPanel.vue` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 27 | template-text | user | Brief |
| 29 | template-text | user | Cancel |
| 30 | template-text | user | Save |
| 38 | attr:placeholder | user | Goal, why it matters, acceptance criteria, constraints. Every job on this plan reads this first. |
| 59 | template-text | agent | Add a brief — goal, acceptance criteria, constraints. Jobs read it with get_plan. |

## `apps/desktop/src/renderer/src/components/planner/PlanJobsPanel.vue` (19)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 39 | script | user | Working |
| 40 | script | user | Stale |
| 41 | script | user | Blocked |
| 42 | script | user | Done |
| 43 | script | user | No report |
| 53 | script | user | Push approved |
| 54 | script | user | Review outdated |
| 55 | script | user | Changes requested |
| 56 | script | user | Not reviewed |
| 89 | script | user | /sessions/${…} |
| 101 | template-text | user | Jobs · |
| 109 | template-text | user | New job |
| 118 | template-text | user | No specific step |
| 124 | attr:placeholder | user | Extra instructions (optional) |
| 127 | template-text | user | Starts a solo session in a new worktree from the project's current HEAD. |
| 134 | template-text | user | Cancel |
| 142 | template-text | user | Launch |
| 148 | template-text | user | No jobs yet. Each job runs in its own worktree and reports progress here. |
| 167 | template-text | user | Step: |

## `apps/desktop/src/renderer/src/views/PlannerDetailView.vue` (87)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 229 | script | user | /plugin/${…}/work-items/${…} |
| 406 | prop:title | user | New step |
| 498 | script | user |    Files in scope: ${…} |
| 499 | script | user |    Additional context: ${…} |
| 502 | script | user |    ⚠ Approval gate: mark this step complete, set plan status="planned", then stop |
| 517 | script | agent | ⏎⏎IMPORTANT: Steps marked with ⚠ Approval gate require you to stop after completing them. Mark the step complete, call update_plan with status="planned", then stop. The user will review and manually resume. |
| 519 | script | agent | Execute the following implementation plan step by step.⏎⏎Plan: ${…} (${…})⏎⏎Steps:⏎${…}⏎⏎Execute each step in sequence (run parallel:true steps concurrently where safe). Mark steps complete as you finish each one using the update_plan MCP tool with id "${…}". Before any git push, call review_push and push only a HEAD it approved.${…} |
| 571 | script | user | /sessions/${…} |
| 597 | script | user | /sessions/${…} |
| 612 | script | agent | ⏎⏎IMPORTANT: Steps marked with ⚠ Approval gate require you to stop after completing them. Mark the step complete, call update_plan with status="planned", then stop. The user will review and manually resume. |
| 614 | script | agent | Execute the following remaining implementation plan steps.⏎⏎Plan: ${…} (${…})⏎Note: Some earlier steps have already been completed. Resume from the first step below.⏎⏎Remaining Steps:⏎${…}⏎⏎Execute each step in sequence. Mark steps complete using the update_plan MCP tool with id "${…}".${…} |
| 635 | script | agent | Revise the steps of an existing plan. Do NOT call create_plan — the plan already exists.⏎⏎Plan id: "${…}"⏎Plan: ${…} — ${…}⏎Original prompt (must not change): "${…}"⏎Current steps:⏎${…}⏎⏎Call update_plan with id "${…}" to replace the steps with a better set.⏎⏎The patch must have exactly this structure (no other top-level keys):⏎{⏎  "status": "planned",⏎  "estimatedMinutes": <sum of all step estimatedMinutes>,⏎  "steps": [⏎    {⏎      "title": "concise actionable step title",⏎      "summary": "one-line description of what this step does",⏎      "instructions": "detailed instructions for the agent executing this step",⏎      "filesInScope": ["path/to/relevant/file.ts"],⏎      "model": "default",⏎      "estimatedMinutes": 10,⏎      "agent": "main",⏎      "parallel": false,⏎      "status": "pending"⏎    }⏎  ]⏎}⏎⏎Guidelines:⏎- model: haiku for reads/audits, sonnet for implementation, opus for architecture⏎- agent: explorer \| main \| qa \| doc⏎- parallel: true if the step can safely run concurrently with its neighbours⏎- Aim for 4–8 focused, concrete steps — no filler⏎- Do NOT include prompt, title, planRef, or workItem in the patch |
| 689 | template-text | user | Loading… |
| 695 | template-text | user | Generating plan… |
| 696 | template-text | user | Claude is writing the plan. It will appear here automatically. |
| 701 | template-text | user | Plan not found. |
| 702 | template-text | user | Back to Planner |
| 719 | template-text | user | PLAN · |
| 734 | template-text | user | Agencies unsupported on this harness |
| 753 | template-text | user | Open session |
| 760 | template-text | user | Pause |
| 774 | template-expr | user | Resuming… |
| 774 | template-expr | user | Resume session |
| 780 | template-text | user | Reset |
| 794 | template-expr | user | Starting… |
| 794 | template-expr | user | Start new agency run |
| 794 | template-expr | user | Start new session |
| 800 | template-text | user | Reset |
| 814 | template-expr | user | Starting… |
| 814 | template-expr | user | Start all steps |
| 823 | template-text | user | Open session |
| 834 | template-expr | user | Planning… |
| 834 | template-expr | user | Re-plan |
| 854 | template-text | user | Regenerating plan — will update automatically when Claude finishes writing… |
| 864 | template-text | user | Status |
| 879 | template-expr | user | Idle |
| 880 | template-expr | user | Planning |
| 881 | template-expr | user | Running |
| 881 | template-expr | user | Complete |
| 888 | template-text | user | Planning Model |
| 897 | template-text | user | Tickets |
| 923 | template-text | user | Estimated |
| 930 | template-expr | user | Elapsed |
| 930 | template-expr | user | Remaining |
| 939 | template-text | user | Progress |
| 940 | template-text | user | drafting… |
| 957 | template-text | user | Prompt |
| 974 | template-expr | user | Add prompt… |
| 989 | template-text | user | STEPS · |
| 991 | template-text | user | steps marked parallel run as sub-agents simultaneously |
| 998 | template-text | user | Add step |
| 1040 | attr:title | user | Approval gate — plan pauses here |
| 1071 | template-text | user | running… |
| 1077 | template-text | user | skipped |
| 1089 | bind:title | user | Remove approval gate |
| 1089 | bind:title | user | Add approval gate — plan pauses after this step |
| 1125 | template-expr | user | Make sequential |
| 1125 | template-expr | user | Mark as parallel |
| 1129 | template-expr | user | Remove approval gate |
| 1129 | template-expr | user | Add approval gate |
| 1133 | template-expr | user | Edit context |
| 1133 | template-expr | user | Attach context |
| 1136 | template-text | user | Change model |
| 1140 | template-text | user | Run only this step |
| 1145 | template-expr | user | Unskip step |
| 1145 | template-expr | user | Skip step |
| 1152 | template-text | user | Remove step |
| 1168 | template-text | user | actual |
| 1171 | template-text | user | agent |
| 1183 | template-text | user | parallel |
| 1190 | template-text | user | gate |
| 1196 | attr:title | user | Has attached context |
| 1206 | template-text | user | Title |
| 1228 | template-text | user | Summary |
| 1234 | template-text | user | Full Instructions |
| 1257 | template-text | user | Click to add instructions… |
| 1265 | template-text | user | Additional Context |
| 1272 | attr:placeholder | user | Notes for Claude when executing this step — e.g. existing patterns, gotchas, relevant files… |
| 1289 | template-text | user | Files in Scope · |
| 1310 | template-text | user | Edit |
| 1314 | template-text | user | Re-plan |
| 1322 | template-expr | user | Make sequential |
| 1322 | template-expr | user | Mark as parallel |
| 1329 | template-expr | user | Edit context |
| 1329 | template-expr | user | Attach context |
| 1336 | template-expr | user | Unskip |
| 1336 | template-expr | user | Skip |

## `apps/desktop/src/renderer/src/views/PlannerListView.vue` (41)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 77 | script | user | /plugin/${…}/work-items/${…} |
| 161 | script ⚠︎ | user | just now |
| 162 | script | user | ${…}m ago |
| 164 | script | user | ${…}h ago |
| 165 | script | user | ${…}d ago |
| 170 | script | user | PL-${…} |
| 188 | script | user | /planner/${…} |
| 198 | script | user | /sessions/${…} |
| 247 | bind:title | user | Scope to a project to create plans |
| 250 | template-text | user | Plan with Claude |
| 256 | template-text | user | Filter |
| 265 | template-text | user | Loading… |
| 273 | template-text | user | Total |
| 276 | template-text | user | plans |
| 280 | template-text | user | Running |
| 283 | template-text | user | in flight |
| 287 | template-text | user | Drafting |
| 290 | template-text | user | being written |
| 294 | template-text | user | Ready |
| 297 | template-text | user | awaiting start |
| 301 | template-text | user | Complete |
| 304 | template-text | user | finished |
| 313 | template-text | user | No plans yet — create one from a work item or start in the Planner. |
| 321 | template-text | user | Plan |
| 322 | template-text | user | Tickets |
| 323 | template-text | user | Progress |
| 324 | template-text | user | Est. Time |
| 370 | template-expr | user | ${…} step${…} so far |
| 370 | template-expr | user | Being written… |
| 370 | template-text | user | · updated |
| 374 | template-text | user | steps · |
| 375 | template-text | user | parallel · updated |
| 410 | template-text | user | drafting… |
| 428 | template-text | user | left |
| 430 | template-text | user | actual |
| 447 | template-text | user | Open plan |
| 454 | template-text | user | Open session |
| 461 | template-text | user | Pause |
| 465 | template-text | user | Re-plan |
| 469 | template-text | user | Archive |
| 477 | template-text | user | Remove plan |
