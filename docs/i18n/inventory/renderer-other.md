# Renderer — other components, composables, stores, lib

183 strings in 36 files. [Back to index](README.md)

## `apps/desktop/src/renderer/index.html` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 13 | html:title | user | AgentKeeper |

## `apps/desktop/src/renderer/src/components/AppHeader.vue` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 34 | attr:aria-label | user | Toggle terminal |
| 46 | attr:aria-label | user | Toggle context panel |

## `apps/desktop/src/renderer/src/components/AppLayout.vue` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 31 | script | user | Terminal |

## `apps/desktop/src/renderer/src/components/CommandAutocomplete.vue` (8)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 19 | script | user | Project |
| 20 | script | user | Global |
| 21 | script | user | From ${…} |
| 21 | script | user | Plugin |
| 27 | error | user | Unknown invocable source: ${…} |
| 72 | template-text | user | ↑↓ Navigate |
| 73 | template-text | user | ↵ or Tab Insert |
| 74 | template-text | user | Esc Close |

## `apps/desktop/src/renderer/src/components/DonutChart.vue` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 28 | script | user | ${…} ${…}deg ${…}deg |
| 32 | script | user | conic-gradient(${…}) |

## `apps/desktop/src/renderer/src/components/EffortPicker.vue` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 30 | template-text | user | Not supported by this model |
| 43 | bind:tooltip | user | Reasoning effort |

## `apps/desktop/src/renderer/src/components/FileMentionList.vue` (6)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 66 | template-text | user | Searching files… |
| 69 | template-text | user | No results |
| 70 | template-text | user | Type to search for files |
| 75 | template-text | user | ↑↓ Navigate |
| 76 | template-text | user | ↵ or Tab Insert |
| 77 | template-text | user | Esc Close |

## `apps/desktop/src/renderer/src/components/FileTree.vue` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 135 | template-text | user | No files |

## `apps/desktop/src/renderer/src/components/MobileSettingsPanel.vue` (8)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 48 | template-text | user | Enable remote access |
| 52 | template-text | user | Port |
| 57 | template-text | user | Secret key |
| 60 | template-text | user | Regenerate |
| 61 | template-expr | user | Copied! |
| 61 | template-expr | user | Copy |
| 66 | template-text | user | Pair with the AgentKeeper companion app |
| 68 | template-text | user | Enter this URL and your secret key in the iOS companion app. |

## `apps/desktop/src/renderer/src/components/project/EditProjectDialog.vue` (10)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 39 | script | user | Failed to update project |
| 48 | template-text | user | Edit project |
| 53 | template-text | user | Project name |
| 58 | template-text | user | This name is only used inside AgentKeeper. |
| 62 | template-text | user | Source folder |
| 66 | template-text | user | Choose… |
| 68 | template-text | user | Changing this does not move or rename files on disk. |
| 75 | template-text | user | Cancel |
| 76 | template-expr | user | Saving… |
| 76 | template-expr | user | Save |

## `apps/desktop/src/renderer/src/components/project/ProjectHoverTooltip.vue` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 26 | template-text | user | session |

## `apps/desktop/src/renderer/src/components/QueryDevtools.vue` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 14 | script | user | Vue Query |

## `apps/desktop/src/renderer/src/components/RightPanel.vue` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 19 | template-text | user | Files |
| 20 | template-text | user | Git Changes |

## `apps/desktop/src/renderer/src/components/ScopeBar.vue` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 56 | template-text | user | Working in |
| 91 | template-text | user | New project… |
| 98 | template-text | user | Manage projects… |

## `apps/desktop/src/renderer/src/components/SettingsSidebar.vue` (6)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 32 | script | user | Back to Sessions |
| 34 | script | user | Back to ${…}${…} |
| 34 | script | user | Back |
| 42 | script | user | Puzzle |
| 65 | attr:aria-label | user | Settings navigation |
| 69 | attr:aria-label | user | Back from Settings |

## `apps/desktop/src/renderer/src/components/UpdatesPill.vue` (16)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 22 | script | user | Updating ${…}… |
| 23 | script | user | Downloading ${…}% |
| 24 | script | user | Restart to update |
| 25 | script ⚠︎ | user | 1 update |
| 25 | script | user | ${…} updates |
| 50 | template-text | user | Updates |
| 51 | template-text | user | Running turns finish on the version they started with. |
| 56 | template-text | user | AgentKeeper |
| 59 | template-text | user | Download |
| 60 | template-text | user | Restart |
| 69 | template-expr | user | Updating… |
| 69 | template-expr | user | Update |
| 71 | template-text | user | How to |
| 75 | template-text | user | Updating… |
| 79 | template-text | user | Settings |
| 80 | template-text | user | Update all |

## `apps/desktop/src/renderer/src/composables/useDictation.ts` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 39 | toast | user | Voice settings |
| 67 | script | user | Microphone disconnected |
| 72 | script | user | Audio processing failed |

## `apps/desktop/src/renderer/src/composables/useGitBranches.ts` (7)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 129 | toast | user | Switched to ${…} |
| 134 | toast | user | Uncommitted changes on current branch |
| 135 | toast | user | Switch to ${…} anyway? Changes are carried over, never lost. |
| 137 | toast | user | Switch anyway |
| 143 | toast | user | Cannot switch — local changes would be overwritten |
| 146 | toast | user | A session is running in this project — stop it before switching branches. |
| 149 | toast | user | Switch failed |

## `apps/desktop/src/renderer/src/composables/useHarnessCapabilities.ts` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 16 | prop:reason | user | Wait for the current turn to finish before changing models. |
| 19 | prop:reason | user | Model selection is unavailable in this session state. |

## `apps/desktop/src/renderer/src/composables/useModelsQuery.ts` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 20 | script | user | ${…} context |
| 45 | script | user | ${…} (unavailable) |
| 127 | prop:label | user | Session default |
| 140 | script | user | Default |

## `apps/desktop/src/renderer/src/composables/usePageScope.ts` (7)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 28 | constant | user | scope. |
| 73 | prop:label | user | All |
| 74 | prop:label | user | Global |
| 78 | prop:label | user | New project… |
| 96 | script | user | All |
| 97 | script | user | Global |
| 98 | script | user | All |

## `apps/desktop/src/renderer/src/composables/usePlanJobs.ts` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 29 | script | user | Step: ${…} (stepId: ${…}) |
| 33 | script | agent | You are one job on plan "${…}" (${…}), plan id ${…}.⏎You work in your own git worktree on branch ${…}. Other jobs may be working on the same plan in parallel.⏎⏎Start by calling get_plan to read the brief, the steps, and what the other jobs are doing.⏎⏎Your assignment:⏎${…}⏎⏎Working rules:⏎- Call report_progress with state "working" when you start${…} and at meaningful milestones, "blocked" if you need a human or another job, and "done" when finished.⏎- Commit your work on this branch.⏎- Before any git push, call review_push. Push only a HEAD it approved; any new commit needs a new review. |
| 39 | script | user | Pick the next unassigned pending step from the plan. |
| 42 | script | user |  (stepId "${…}") |
| 75 | script | user | plan/${…}-${…} |

## `apps/desktop/src/renderer/src/composables/useProviderWorkItems.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 9 | constant | user | Provider not available |

## `apps/desktop/src/renderer/src/composables/useSettingsLeavePrompt.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 8 | native-dialog | user | Save your changes before leaving?⏎⏎Choose OK to save or Cancel to discard. |

## `apps/desktop/src/renderer/src/composables/useUnifiedSessions.ts` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 129 | script ⚠︎ | user | (no user message) |
| 157 | script | user | /sessions/${…} |
| 163 | script | user | /sessions/${…} |
| 174 | script | user | /sessions/${…} |
| 211 | script | user | /sessions/${…} |

## `apps/desktop/src/renderer/src/composables/useUpdates.ts` (17)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 27 | toast | user | Update download failed |
| 55 | toast | user | Could not check for harness updates |
| 62 | toast | user | ${…} updated to ${…} |
| 63 | toast | user | New turns use the new version; running turns finish on the old one. |
| 66 | toast | user | ${…} is unchanged |
| 68 | toast | user | ${…} update failed |
| 70 | toast | user | Details |
| 83 | toast | user | ${…} update failed |
| 106 | script | user | ${…}, and ${…} |
| 122 | script | user | agentkeeper@${…} |
| 136 | prop:label | user | Review |
| 139 | toast | user | ${…} ${…} is available |
| 140 | toast | user | You have ${…}. |
| 141 | toast | user | Update |
| 148 | toast | user | AgentKeeper ${…} is available |
| 148 | toast | user | Updates available for ${…} |
| 149 | toast | user | Update all |

## `apps/desktop/src/renderer/src/composables/useVoiceConversation.ts` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 112 | script | user | Please check your microphone and voice settings. |
| 152 | script | user | Please check the session. |
| 221 | script | user | Transcribing… |
| 223 | script | user | Review · Say “send” or press ⌘↩ |
| 225 | script | user | Working… |

## `apps/desktop/src/renderer/src/lib/composerPrediction.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 18 | script | user | [Choice requested: ${…}] |

## `apps/desktop/src/renderer/src/lib/format.ts` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 9 | script ⚠︎ | user | just now |
| 10 | script ⚠︎ | user | just now |
| 13 | script | user | ${…}m ago |
| 17 | script | user | ${…}h ago |
| 21 | script | user | ${…}d ago |

## `apps/desktop/src/renderer/src/lib/notificationSound.ts` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 6 | script | user | Chime |
| 7 | script | user | Bell |
| 8 | script | user | Ping |
| 9 | script | user | Ding |
| 10 | script | user | Pulse |

## `apps/desktop/src/renderer/src/lib/sdk-normalize.ts` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 184 | script | user | Create |
| 186 | script | user | Delete |
| 187 | script | user | Edit |
| 201 | script | user | Tool |
| 224 | script | user | Tool |

## `apps/desktop/src/renderer/src/lib/settingsSections.ts` (12)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 11 | prop:label | user | General |
| 12 | prop:label | user | Models & Harnesses |
| 13 | prop:label | user | Appearance |
| 14 | prop:label | user | Plugins |
| 15 | prop:label | user | Voice |
| 16 | prop:label | user | Remote |
| 17 | prop:label | user | MCP Servers |
| 18 | prop:label | user | Updates |
| 19 | prop:label | user | Data & Reset |
| 22 | script | user | Settings |
| 22 | script | user | Integrations |
| 22 | script | user | System |

## `apps/desktop/src/renderer/src/lib/shortcutKeys.ts` (14)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 23 | script | user | Space |
| 24 | script | user | Tab |
| 25 | script | user | Esc |
| 29 | script | user | Ctrl |
| 30 | script | user | Win |
| 32 | script | user | Ctrl |
| 33 | script | user | Ctrl |
| 34 | script | user | Alt |
| 35 | script | user | Alt |
| 36 | script | user | Shift |
| 37 | script | user | Enter |
| 38 | script | user | Space |
| 39 | script | user | Tab |
| 40 | script | user | Esc |

## `apps/desktop/src/renderer/src/stores/sessions.ts` (12)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 168 | toast | user | Session ready |
| 171 | toast | user | Open |
| 172 | script | user | /sessions/${…} |
| 451 | error | user | Session ${…} not found |
| 466 | error | user | Session ${…} not found |
| 495 | prop:text | user | Interrupted. |
| 998 | error | user | Not a draft session |
| 1020 | script | user | The working tree has uncommitted changes. |
| 1022 | script | user | Another session is running in this project. |
| 1024 | error | user | Could not switch to ${…}: ${…} |
| 1030 | error | user | Selected agency not found |
| 1698 | script | user | /sessions/${…} |

## `apps/desktop/src/renderer/src/stores/terminalStore.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 34 | script | user | Terminal |

## `apps/desktop/src/renderer/src/voice/player.ts` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 24 | error | user | No local system voice available |
