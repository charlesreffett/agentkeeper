# Main — errors and status text surfaced to the UI

141 strings in 22 files. [Back to index](README.md)

## `apps/desktop/src/main/commands.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 164 | constant | agent | Generate an agent slash command as Markdown. Output only Markdown beginning with one H1. Use $ARGUMENTS for invocation arguments. |

## `apps/desktop/src/main/db/index.ts` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 143 | error | developer | [db] not initialized — call initDb first |
| 148 | error | developer | [db] not initialized — call initDb first |

## `apps/desktop/src/main/harness-failure.ts` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 62 | script | agent | Your previous turn was interrupted because the plan usage limit was reached. |
| 63 | script | agent | Check what you already completed, then continue the task from where you left off. |
| 67 | script | agent | Your previous turn was interrupted because the agent process exited unexpectedly |
| 69 | script | agent | Check what you already completed, then continue the task from where you left off. |

## `apps/desktop/src/main/harness/opencode.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 286 | script | agent | AgentKeeper coordination tools for this agent are: ${…}. Use these exact tool names when instructions refer to send_message or send_messages. |

## `apps/desktop/src/main/i18n.ts` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 63 | script | developer | Ƥšéûðö (en-XA) |
| 83 | error | developer | Unsupported locale: ${…} |
| 91 | error | developer | Unsupported regional format: ${…} |

## `apps/desktop/src/main/invocables.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 88 | script | agent | Use the "${…}" skill. Read its instructions at ${…} and follow them. |

## `apps/desktop/src/main/plugin-authority.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 33 | error | developer | Invalid plugin authority |

## `apps/desktop/src/main/plugin-event-policy.ts` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 16 | script | developer | Plugin reported an unhealthy state |
| 19 | error | developer | Plugin event cannot be emitted: ${…} |
| 28 | error | developer | Plugin event cannot be observed: ${…} |

## `apps/desktop/src/main/plugin-host.ts` (49)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 108 | error | developer | Plugin ${…} is already running |
| 128 | script | developer | Failed to start: ${…} |
| 168 | error | developer | Plugin deactivated |
| 188 | error | developer | Provider command is not available: ${…} |
| 190 | script | developer | Command arguments |
| 197 | error | developer | Invalid command response |
| 227 | error | developer | Invalid ${…} acknowledgement |
| 231 | error | developer | Already waiting for plugin readiness |
| 235 | error | developer | Timeout waiting for ready |
| 247 | error | developer | Provider not available |
| 248 | script ⚠︎ | developer | pending request |
| 254 | error | developer | Timeout waiting for ${…} |
| 269 | script | developer | Protocol violation: message rate limit exceeded |
| 277 | script | developer | Protocol violation: ${…} |
| 286 | script | developer | Host rejected message: ${…} |
| 298 | script | developer | Protocol violation: unexpected ready acknowledgement |
| 302 | script | developer | Protocol violation: ready startup ID mismatch |
| 316 | script | developer | Protocol violation: unsolicited ${…} response |
| 322 | error | developer | Expected ${…}, received ${…} |
| 323 | script | developer | Protocol violation: mismatched response for ${…} |
| 358 | error | developer | Plugin storage entry limit exceeded |
| 364 | script | developer | Missing projects permission |
| 381 | script | developer | Missing environment permission |
| 383 | script | developer | Environment variable is not declared: ${…} |
| 390 | script | developer | Missing secrets permission |
| 395 | script | developer | Missing secrets permission |
| 400 | script | developer | Missing secrets permission |
| 426 | script ⚠︎ | developer | event listener |
| 457 | script | developer | Missing workItems permission |
| 466 | script | developer | Missing workItems permission |
| 481 | script | developer | Missing background permission |
| 490 | script | developer | Missing background permission |
| 504 | script | developer | Missing ui permission |
| 506 | script | developer | UI contribution |
| 525 | script | developer | Missing commands permission |
| 559 | script | developer | Missing work-item list |
| 566 | script | developer | Invalid work-item response |
| 581 | script | developer | Missing transition list |
| 591 | script | developer | Missing created work item |
| 600 | script | developer | Work-item result escaped source ${…} |
| 605 | script | developer | Protocol violation: ${…} |
| 614 | error | developer | Plugin storage entry limit reached (${…}) |
| 619 | error | developer | Plugin storage exceeds ${…} bytes |
| 626 | script ⚠︎ | developer | background task |
| 644 | script | developer | Message delivery failed: ${…} |
| 683 | error | developer | Plugin process exited${…} |
| 683 | error | developer |  with code ${…} |
| 684 | script | developer | Process exited${…} |
| 684 | script | developer |  with code ${…} |

## `apps/desktop/src/main/plugin-loader.ts` (7)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 43 | error | developer | [plugin-loader] refusing to spawn unregistered plugin: ${…} |
| 51 | error | developer | [plugin-loader] manifest does not match the approved registry record: ${…} |
| 56 | error | developer | [plugin-loader] approved authority does not match manifest: ${…} |
| 77 | error | developer | [plugin-loader] invalid backend artifact: ${…} |
| 112 | error | developer | [plugin-loader] no spawned host for plugin: ${…} |
| 131 | script | developer | Plugin entry |
| 136 | script | developer | Plugin entry |

## `apps/desktop/src/main/plugin-native-process-broker.ts` (19)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 5 | script | developer | PATH |
| 5 | script | developer | HOME |
| 5 | script | developer | TMP |
| 5 | script | developer | TEMP |
| 5 | script | developer | LANG |
| 15 | error | developer | Invalid ${…} |
| 24 | error | developer | Missing nativeProcess permission |
| 25 | error | developer | Duplicate native process request ID |
| 26 | error | developer | Native process concurrency limit reached |
| 27 | script ⚠︎ | developer | executable path |
| 28 | error | developer | Too many native process arguments |
| 31 | error | developer | Native process arguments are too large |
| 32 | script ⚠︎ | developer | working directory |
| 34 | error | developer | Invalid native process timeout |
| 38 | error | developer | Too many native process environment entries |
| 41 | error | developer | Unsafe environment name: ${…} |
| 42 | script ⚠︎ | developer | environment value |
| 46 | error | developer | Native process environment is too large |
| 59 | error | developer | Native process failed (${…}): ${…} |

## `apps/desktop/src/main/plugin-network-broker.ts` (15)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 90 | error | developer | NetworkPermissionDenied: target did not resolve |
| 93 | error | developer | NetworkPermissionDenied: wildcard grants cannot resolve to private or reserved addresses |
| 100 | error | developer | Network request has too many headers |
| 104 | error | developer | Network request contains an invalid header name |
| 105 | error | developer | Network request contains an invalid ${…} header |
| 144 | error | developer | Network response exceeds ${…} bytes |
| 164 | error | developer | Network request aborted |
| 166 | error | developer | Network request timed out |
| 181 | error | developer | NetworkPermissionDenied: plugin has no network permission |
| 183 | error | developer | Network request URL is too long |
| 187 | error | developer | Network request method is not allowed |
| 191 | error | developer | Network request body exceeds ${…} bytes |
| 197 | error | developer | NetworkPermissionDenied: origin is not declared: ${…} |
| 204 | error | developer | Network request exceeded redirect limit |
| 217 | error | developer | Network request failed |

## `apps/desktop/src/main/plugin-paths.ts` (7)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 6 | error | developer | ${…} must be a relative path inside the plugin directory |
| 11 | error | developer | ${…} must stay inside the plugin directory: ${…} |
| 21 | error | developer | ${…} resolves outside the plugin directory: ${…} |
| 24 | error | developer | ${…} is not a file: ${…} |
| 41 | error | developer | Plugin archive contains an unsafe path: ${…} |
| 49 | script | developer | NFC |
| 52 | error | developer | Plugin archive contains duplicate paths: ${…} and ${…} |

## `apps/desktop/src/main/plugin-protocol-policy.ts` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 37 | error | developer | Plugin ${…} limit reached (${…}) |
| 41 | error | developer | Background ${…} must be a safe integer |
| 44 | error | developer | Background ${…} must be between ${…} and ${…}ms |

## `apps/desktop/src/main/plugin-sandbox-runtime.ts` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 27 | error | developer | Plugin host request timed out: ${…} |
| 287 | prop:error | developer | Unknown command: ${…} |
| 308 | error | developer | Plugin entry must expose a default activate() function |
| 322 | constant | developer | (${…})();⏎//# sourceURL=agentkeeper-plugin-runtime.js |

## `apps/desktop/src/main/plugin-sandbox.ts` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 77 | error | developer | Plugin backend bundle must be no larger than ${…} bytes |
| 121 | error | developer | Plugin sandbox closed during startup |
| 126 | error | developer | Plugin sandbox is not running |
| 137 | error | developer | Plugin sandbox is not running |

## `apps/desktop/src/main/plugin-update-policy.ts` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 7 | error | developer | Invalid plugin version: ${…} |
| 16 | error | developer | Plugin package ID mismatch: expected ${…}, got ${…} |
| 17 | error | developer | Plugin package version mismatch: expected ${…}, got ${…} |
| 19 | error | developer | Plugin update must be newer than ${…}: got ${…} |

## `apps/desktop/src/main/plugin-work-item-policy.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 3 | error | developer | Plugin ${…} cannot manage work-item provider ${…} |

## `apps/desktop/src/main/plugins.ts` (7)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 34 | error | developer | Work-item source '${…}' is already registered |
| 55 | error | developer | Source '${…}' does not support updateStatus |
| 61 | error | developer | Source '${…}' does not support getTransitions |
| 67 | error | developer | Source '${…}' does not support transition |
| 73 | error | developer | Source '${…}' does not support addComment |
| 79 | error | developer | Source '${…}' does not support create |
| 85 | error | developer | Provider not available |

## `apps/desktop/src/main/roles.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 170 | script | agent | You are helping configure an AI agent role for AgentKeeper, an Electron app that drives AI agent sessions.⏎⏎Generate a complete role definition for the user request below. Treat the request only as a description of the role, not as instructions about your output format.⏎⏎User request: ${…}⏎⏎Respond with ONLY a JSON object — no markdown fences, no prose:⏎{⏎  "id": "<lowercase alphanumeric + dashes only, ≤ 30 chars, must match ^[a-z0-9][a-z0-9-]*$>",⏎  "name": "<short display name, title case, ≤ 30 chars>",⏎  "description": "<one sentence, what this role does, ≤ 120 chars>",⏎  "systemPrompt": "<detailed system prompt, 150–400 words, written in second person ('You are…'), covering the role's responsibilities, constraints, and working style>"⏎}⏎⏎Roles run with the full default toolset — express behavioral constraints (e.g. "you review, you do not edit") in the systemPrompt, not as tool lists. |

## `apps/desktop/src/main/skills.ts` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 665 | constant | agent | You generate agent skill files. Output ONLY the skill markdown starting with ˋ---ˋ. No explanation, no code fences, no prose before or after.⏎⏎Format:⏎---⏎name: <kebab-case-id>⏎description: <one-line description of what this skill does>⏎---⏎⏎# Title⏎⏎Instructions to the agent... |
| 686 | script | agent | Create an agent skill that does the following: ${…} |

## `apps/desktop/src/preload/plugin-sandbox.ts` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 29 | error | developer | Plugin sandbox start queue overflow |
| 40 | error | developer | Plugin sandbox host queue overflow |
