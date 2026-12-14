# Shared — labels and messages crossing main ↔ renderer

65 strings in 8 files. [Back to index](README.md)

## `apps/desktop/src/shared/file-mentions.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 49 | script | agent | ${…}⏎⏎Referenced file paths relative to the session cwd (contents are not included): ${…} |

## `apps/desktop/src/shared/i18n/catalog-check.ts` (12)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 58 | script ⚠︎ | developer | missing en catalog |
| 65 | script | developer | ${…}: unknown catalog directory |
| 70 | script | developer | ${…}: overlay has no ${…} base catalog |
| 74 | script | developer | ${…}: missing ${…} |
| 80 | script | developer | ${…}: unknown key ${…} |
| 84 | script | developer | ${…}: ${…} does not compile: ${…} |
| 87 | script | developer | en: ${…} has ${…} plural branches; English uses one \| other |
| 94 | script | developer | ${…}: ${…} placeholders {${…}} differ from {${…}} |
| 101 | script | developer | ${…}: ${…} branch ${…} placeholders {${…}} differ from {${…}} |
| 108 | script | developer | ${…}: ${…} has ${…} plural branches; expected ${…} |
| 110 | script | developer | ${…}: ${…} repeats the ${…} text; delete it from the overlay |
| 112 | script | developer | ${…}: ${…} is still English; translate it or add it to the untranslated allowlist |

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
| 43 | script | developer | GB |
| 43 | script | developer | UK |
| 43 | script | developer | AU |
| 43 | script | developer | NZ |
| 43 | script | developer | IE |
| 43 | script | developer | IN |
| 43 | script | developer | ZA |
| 43 | script | developer | SG |
| 43 | script | developer | HK |
| 43 | script | developer | MT |
| 43 | script | developer | PK |
| 43 | script | developer | NG |
| 43 | script | developer | KE |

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
| 34 | script | agent | Image description:  |
| 51 | script | agent | Requirements and decisions |
| 52 | script | agent | Progress and open work |
| 53 | script | agent | Recent conversation |

## `apps/desktop/src/shared/session-language.ts` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 34 | script | agent | Reply to the user in ${…} unless they ask for another language.  |
| 35 | script | agent | Keep code, identifiers, commit messages, and branch names in the project's existing conventions.  |
| 36 | script | agent | Plan titles and step text are shown to the user, so write them in ${…} too. |
| 41 | script | agent | The session no longer has a reply-language preference. Reply in whatever language fits the conversation. |
| 42 | script | agent | ${…}⏎The user changed this session's reply language. ${…}⏎${…}⏎⏎ |

## `apps/desktop/src/shared/transcript-history.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 6 | script | agent | Prior conversation for context only. Check the current workspace before continuing. The current request follows the closing tag. |
