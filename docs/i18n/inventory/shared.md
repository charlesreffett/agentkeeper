# Shared — labels and messages crossing main ↔ renderer

111 strings in 11 files. [Back to index](README.md)

## `apps/desktop/src/shared/file-mentions.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 49 | script | user | ${…}⏎⏎Referenced file paths relative to the session cwd (contents are not included): ${…} |

## `apps/desktop/src/shared/i18n/catalog-check.ts` (11)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 58 | script ⚠︎ | developer | missing en catalog |
| 65 | script | developer | ${…}: unknown catalog directory |
| 70 | script | developer | ${…}: overlay has no ${…} base catalog |
| 74 | script | developer | ${…}: missing ${…} |
| 80 | script | developer | ${…}: unknown key ${…} |
| 84 | script | developer | ${…}: ${…} does not compile: ${…} |
| 87 | script | developer | en: ${…} has ${…} plural branches; English uses one \| other |
| 91 | script | developer | ${…}: ${…} placeholders {${…}} differ from {${…}} |
| 96 | script | developer | ${…}: ${…} has ${…} plural branches; expected ${…} |
| 98 | script | developer | ${…}: ${…} repeats the ${…} text; delete it from the overlay |
| 100 | script | developer | ${…}: ${…} is still English; translate it or add it to the untranslated allowlist |

## `apps/desktop/src/shared/i18n/format.ts` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 69 | script | developer | USD |
| 95 | script | developer | du\|${…}\|${…} |

## `apps/desktop/src/shared/i18n/locales.ts` (27)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 22 | script | developer | English (US) |
| 22 | script | developer | American English |
| 23 | script | developer | English (UK) |
| 23 | script | developer | British English |
| 24 | script | developer | Russian |
| 25 | script | developer | Ukrainian |
| 26 | script | developer | Español (España) |
| 26 | script | developer | European Spanish |
| 27 | script | developer | Español (Latinoamérica) |
| 27 | script | developer | Latin American Spanish |
| 28 | script | developer | Français (France) |
| 28 | script | developer | French |
| 29 | script | developer | Français (Canada) |
| 29 | script | developer | Canadian French |
| 39 | script | developer | GB |
| 39 | script | developer | UK |
| 39 | script | developer | AU |
| 39 | script | developer | NZ |
| 39 | script | developer | IE |
| 39 | script | developer | IN |
| 39 | script | developer | ZA |
| 39 | script | developer | SG |
| 39 | script | developer | HK |
| 39 | script | developer | MT |
| 39 | script | developer | PK |
| 39 | script | developer | NG |
| 39 | script | developer | KE |

## `apps/desktop/src/shared/prompts/planner.ts` (13)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 5 | script | agent | Step: ${…} (stepId: ${…}) |
| 9 | script | agent | You are one job on plan "${…}" (${…}), plan id ${…}.⏎You work in your own git worktree on branch ${…}. Other jobs may be working on the same plan in parallel.⏎⏎Start by calling get_plan to read the brief, the steps, and what the other jobs are doing.⏎⏎Your assignment:⏎${…}⏎⏎Working rules:⏎- Call report_progress with state "working" when you start${…} and at meaningful milestones, "blocked" if you need a human or another job, and "done" when finished.⏎- Commit your work on this branch.⏎- Before any git push, call review_push. Push only a HEAD it approved; any new commit needs a new review. |
| 15 | script | agent | Pick the next unassigned pending step from the plan. |
| 18 | script | agent |  (stepId "${…}") |
| 31 | script | agent |    Files in scope: ${…} |
| 32 | script | agent |    Additional context: ${…} |
| 35 | script | agent |    ⚠ Approval gate: mark this step complete, set plan status="planned", then stop |
| 46 | script | agent | ⏎⏎IMPORTANT: Steps marked with ⚠ Approval gate require you to stop after completing them. Mark the step complete, call update_plan with status="planned", then stop. The user will review and manually resume. |
| 48 | script | agent | Execute the following implementation plan step by step.⏎⏎Plan: ${…} (${…})⏎⏎Steps:⏎${…}⏎⏎Execute each step in sequence (run parallel:true steps concurrently where safe). Mark steps complete as you finish each one using the update_plan MCP tool with id "${…}". Before any git push, call review_push and push only a HEAD it approved.${…} |
| 63 | script | agent | ⏎⏎IMPORTANT: Steps marked with ⚠ Approval gate require you to stop after completing them. Mark the step complete, call update_plan with status="planned", then stop. The user will review and manually resume. |
| 65 | script | agent | Execute the following remaining implementation plan steps.⏎⏎Plan: ${…} (${…})⏎Note: Some earlier steps have already been completed. Resume from the first step below.⏎⏎Remaining Steps:⏎${…}⏎⏎Execute each step in sequence. Mark steps complete using the update_plan MCP tool with id "${…}".${…} |
| 79 | script | agent | Revise the steps of an existing plan. Do NOT call create_plan — the plan already exists.⏎⏎Plan id: "${…}"⏎Plan: ${…} — ${…}⏎Original prompt (must not change): "${…}"⏎Current steps:⏎${…}⏎⏎Call update_plan with id "${…}" to replace the steps with a better set.⏎⏎The patch must have exactly this structure (no other top-level keys):⏎{⏎  "status": "planned",⏎  "estimatedMinutes": <sum of all step estimatedMinutes>,⏎  "steps": [⏎    {⏎      "title": "concise actionable step title",⏎      "summary": "one-line description of what this step does",⏎      "instructions": "detailed instructions for the agent executing this step",⏎      "filesInScope": ["path/to/relevant/file.ts"],⏎      "model": "default",⏎      "estimatedMinutes": 10,⏎      "agent": "main",⏎      "parallel": false,⏎      "status": "pending"⏎    }⏎  ]⏎}⏎⏎Guidelines:⏎- model: haiku for reads/audits, sonnet for implementation, opus for architecture⏎- agent: explorer \| main \| qa \| doc⏎- parallel: true if the step can safely run concurrently with its neighbours⏎- Aim for 4–8 focused, concrete steps — no filler⏎- Do NOT include prompt, title, planRef, or workItem in the patch |
| 118 | script | agent | Analyze this task and create a detailed implementation plan.⏎Task: ${…} — ${…}${…}⏎⏎A draft plan has been created with id "${…}".⏎Update it by calling the update_plan MCP tool with id "${…}" and the full plan.⏎⏎The plan must have this structure:⏎{⏎  "status": "planned",⏎  "estimatedMinutes": <sum of all step estimatedMinutes>,⏎  "steps": [⏎    {⏎      "title": "concise actionable step title",⏎      "summary": "one-line description of what this step does",⏎      "instructions": "detailed instructions for the agent executing this step",⏎      "filesInScope": ["path/to/relevant/file.ts"],⏎      "model": "default",⏎      "estimatedMinutes": 10,⏎      "agent": "main",⏎      "parallel": false,⏎      "status": "pending"⏎    }⏎  ]⏎}⏎⏎Guidelines:⏎- model: haiku for reads/audits, sonnet for implementation, opus for architecture⏎- agent: explorer \| main \| qa \| doc⏎- parallel: true if the step can safely run concurrently with its neighbours⏎- Aim for 4–8 focused, concrete steps — no filler⏎- Keep externalRef "${…}", title "${…}", workItemId "" |

## `apps/desktop/src/shared/session-context.ts` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 34 | script | user | Image description:  |
| 51 | script | user | Requirements and decisions |
| 52 | script | user | Progress and open work |
| 53 | script | user | Recent conversation |

## `apps/desktop/src/shared/theme.ts` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 49 | constant | user | 'Inter Variable', InterVariable, Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif |
| 50 | constant | user | ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace |
| 54 | prop:label | user | Default (Inter) |
| 55 | prop:label | user | Match system |
| 57 | prop:label | user | Dyslexia-friendly (OpenDyslexic) |

## `apps/desktop/src/shared/themePresets.ts` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 15 | prop:label | user | Graphite |
| 20 | prop:label | user | Paper |
| 28 | prop:label | user | Forest |
| 36 | prop:label | user | Dusk |
| 44 | prop:label | user | High contrast |

## `apps/desktop/src/shared/transcript-grouping.ts` (40)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 117 | script | user | ${…}-phase-0 |
| 149 | script | user | ${…}-phase-${…} |
| 256 | script | user | Thinking… |
| 312 | script | user | Read |
| 312 | script | user | Reading |
| 313 | script | user | Created |
| 313 | script | user | Creating |
| 314 | script | user | Wrote |
| 314 | script | user | Writing |
| 315 | script | user | Edited |
| 315 | script | user | Editing |
| 316 | script | user | Deleted |
| 316 | script | user | Deleting |
| 318 | script | user | Ran |
| 318 | script | user | Running |
| 320 | script | user | Fetched |
| 320 | script | user | Fetching |
| 323 | script | user | for ${…}${…} |
| 323 | script | user |  in ${…} |
| 324 | script | user | Searched |
| 324 | script | user | Searching |
| 324 | script | user | Ran |
| 326 | script | user | Listed |
| 326 | script | user | Listing |
| 329 | script | user | Delegated |
| 329 | script | user | Delegating |
| 332 | script | user | Called |
| 332 | script | user | Calling |
| 344 | script ⚠︎ | user | system event |
| 344 | script ⚠︎ | user | system events |
| 348 | script | user | Changed |
| 348 | script | user | Changing |
| 348 | script | user | Ran |
| 348 | script | user | Running |
| 349 | script | user | Ran |
| 349 | script | user | Running |
| 349 | script | user | Received |
| 349 | script | user | Receiving |
| 349 | script | user | Called |
| 349 | script | user | Calling |

## `apps/desktop/src/shared/transcript-history.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 5 | script | user | Prior conversation for context only. Check the current workspace before continuing. The current request follows the closing tag. |

## `apps/desktop/src/shared/voice-settings.ts` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 30 | script | user | Control+Space |
| 30 | script | user | Alt+Space |
