# Renderer — roles, agencies, graph

154 strings in 15 files. [Back to index](README.md)

## `apps/desktop/src/renderer/src/components/agencies/AddRolePanel.vue` (21)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 6 | template-text | user | Roles |
| 14 | template-text | user | New role |
| 23 | template-text | user | NAME |
| 28 | attr:placeholder | user | e.g. Perf Profiler |
| 37 | template-text | user | ICON |
| 55 | template-text | user | ACCENT |
| 69 | template-text | user | DEFAULT MODEL |
| 84 | template-text | user | TAGLINE |
| 88 | attr:placeholder | user | One line on what it does |
| 99 | template-text | user | Cancel |
| 105 | template-text | user | Create & add |
| 116 | attr:placeholder | user | Search roles... |
| 123 | template-text | user | No roles found |
| 150 | template-text | user | Click a role to drop it on the canvas. |
| 185 | prop:label | user | Architect |
| 186 | prop:label | user | Developer |
| 189 | prop:label | user | Reviewer |
| 190 | prop:label | user | Writer |
| 191 | prop:label | user | Analyst |
| 192 | prop:label | user | Security |
| 193 | prop:label | user | Automation |

## `apps/desktop/src/renderer/src/components/agencies/AgencyDetailPanel.vue` (21)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 5 | template-text | user | Agency |
| 11 | template-text | user | Entry points |
| 23 | template-text | user | Flows |
| 25 | template-expr | user | Any-to-any |
| 25 | template-expr | user | ${…} explicit flow${…} |
| 34 | template-text | user | ID |
| 43 | template-text | user | Scope |
| 48 | template-text | user | Project |
| 49 | template-text | user | Global |
| 54 | template-text | user | Name |
| 63 | template-text | user | Description |
| 71 | template-text | user | Notes |
| 85 | template-text | user | Discard |
| 93 | template-text | user | Save changes |
| 105 | template-text | user | Delete agency… |
| 110 | template-text | user | Delete " |
| 110 | template-text | user | "? This cannot be undone. |
| 112 | template-text | user | Cancel |
| 115 | template-text | user | Delete |
| 208 | script | user | Name is required. |
| 213 | script | user | ID must be lowercase letters, digits, or dashes. |

## `apps/desktop/src/renderer/src/components/agencies/AgencyList.vue` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 3 | template-text | user | Loading… |
| 8 | template-text | user | No agencies yet. Create roles first, then bundle them into an agency. |
| 29 | template-text | user | role |

## `apps/desktop/src/renderer/src/components/agencies/ConnectionPanel.vue` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 5 | template-text | user | Connection |
| 9 | attr:title | user | Close |
| 28 | template-text | user | Flip direction |
| 35 | template-text | user | Remove connection |

## `apps/desktop/src/renderer/src/components/agencies/NewAgencyModal.vue` (18)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 6 | template-text | user | New agency |
| 19 | template-text | user | Name |
| 23 | attr:placeholder | user | Delivery Team |
| 29 | template-text | user | ID |
| 31 | template-text | user | · auto from name |
| 36 | attr:placeholder | user | delivery-team |
| 42 | template-text | user | Description |
| 46 | attr:placeholder | user | PM plans, Dev implements, QA reviews |
| 53 | template-text | user | No roles available. Create roles first. |
| 64 | template-text | user | Ready to create. |
| 69 | template-text | user | Cancel |
| 70 | template-text | user | Create |
| 112 | script | user | NFKD |
| 131 | script | user | Set an ID. |
| 132 | script | user | ID must be lowercase letters, digits, or dashes. |
| 133 | script | user | Set a name. |
| 134 | script | user | Add at least one role. |
| 135 | script | user | Mark at least one role as an entry point ★. |

## `apps/desktop/src/renderer/src/components/agencies/NewAgencyTransfer.vue` (9)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 9 | attr:placeholder | user | Search available roles… |
| 26 | template-expr | user | No matches. |
| 26 | template-expr | user | All roles added. |
| 34 | template-text | user | selected |
| 38 | template-text | user | Mark ≥1 entry ★ |
| 52 | bind:title | user | Entry point — click to unmark |
| 52 | bind:title | user | Mark as entry point |
| 62 | attr:title | user | Remove |
| 71 | template-text | user | No roles selected. Click a role on the left to add it. |

## `apps/desktop/src/renderer/src/components/agencies/RoleInAgencyPanel.vue` (26)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 20 | template-text | user | Agent · This Agency |
| 34 | template-text | user | Placement |
| 40 | template-text | user | Entry point |
| 41 | template-text | user | Receives the ticket first |
| 48 | template-text | user | Open messaging |
| 49 | template-text | user | Any-to-any, ignores wired edges |
| 61 | template-text | user | Instances |
| 63 | template-text | user | parallel copies |
| 97 | template-text | user | Min |
| 113 | template-text | user | Max |
| 136 | template-text | user | Run policy |
| 141 | template-text | user | On failure |
| 161 | template-text | user | Pause for review |
| 162 | template-text | user | Hold this agent's output for a human before handoff |
| 178 | template-text | user | Open role editor |
| 186 | template-text | user | Remove from this agency |
| 256 | prop:label | user | Fixed |
| 257 | prop:label | user | Elastic |
| 297 | script | user | Every instance starts with the session and stays for its whole life. |
| 298 | script | user | Keeps ${…} warm, grows to ${…} under load. Overflow instances flush their work and retire when idle. |
| 304 | prop:label | user | Block |
| 305 | prop:label | user | Continue |
| 306 | prop:label | user | Retry |
| 313 | script | user | A failure here halts the whole agency. |
| 314 | script | user | Other agents proceed; this failure is noted. |
| 315 | script | user | The agent is retried up to the run limit before continuing. |

## `apps/desktop/src/renderer/src/components/graph/AgencyInstanceNode.vue` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 28 | template-text | user | entry |
| 37 | attr:title | user | Collapse instances |

## `apps/desktop/src/renderer/src/components/graph/AgencyRoleNode.vue` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 47 | template-text | user | entry |
| 51 | template-text | user | open |
| 61 | bind:title | user | Collapse instances |
| 61 | bind:title | user | Expand instances |

## `apps/desktop/src/renderer/src/components/graph/AnyToAnyOverlay.vue` (1)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 4 | template-text | user | Any-to-any messaging — add a flow to restrict communication |

## `apps/desktop/src/renderer/src/components/graph/FlowCanvas.vue` (5)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 35 | template-text | user | drag to connect |
| 37 | template-text | user | ⌫ to delete |
| 148 | script | user | ${…}px |
| 149 | script | user | ${…}px |
| 198 | script | user | Layers |

## `apps/desktop/src/renderer/src/components/graph/GradientEdge.vue` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 45 | attr:aria-label | user | Remove connection |
| 89 | script | user | ag-edge-${…} |

## `apps/desktop/src/renderer/src/components/graph/useFlowGraph.ts` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 180 | prop:label | user | Elastic · on demand |
| 244 | script | user | Layers |
| 483 | toast | user | Cannot remove entry point |
| 484 | toast | user | Mark another role as the entry point before removing this one. |

## `apps/desktop/src/renderer/src/views/AgenciesView.vue` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 19 | template-text | user | New agency |
| 48 | template-text | user | Saved |
| 58 | template-text | user | Add role |
| 66 | template-text | user | Select an agency to view its graph |

## `apps/desktop/src/renderer/src/views/RolesView.vue` (30)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 162 | script | user | Name is required. |
| 166 | script | user | ID is required. |
| 171 | script | user | ID must be lowercase letters, digits, and dashes — used as the filename. |
| 200 | native-dialog | user | Remove role "${…}" (${…})? |
| 237 | template-text | user | New role |
| 242 | template-text | user | Loading… |
| 248 | template-text | user | No roles yet. Create one — they live in |
| 250 | template-text | user | (project) or |
| 252 | template-text | user | (global). |
| 281 | template-text | user | Select a role to edit, or create a new one. |
| 288 | template-text | user | ID (filename) |
| 292 | attr:placeholder | user | developer |
| 298 | template-text | user | Name |
| 302 | attr:placeholder | user | Developer |
| 308 | template-text | user | Description |
| 312 | attr:placeholder | user | Full-stack developer focused on clean code |
| 319 | template-text | user | Default model |
| 331 | template-text | user | Effort |
| 336 | template-text | user | SDK default |
| 345 | template-text | user | Generate with AI |
| 349 | attr:placeholder | user | Describe the role, e.g. "A TypeScript developer who writes tests and reviews PRs" |
| 354 | template-expr | user | Generating… |
| 354 | template-expr | user | Generate |
| 380 | template-text | user | Delete |
| 385 | template-text | user | Cancel |
| 387 | template-expr | user | Saving… |
| 387 | template-expr | user | Save |
| 395 | template-text | user | System prompt |
| 398 | attr:placeholder | agent | You are a senior developer focused on… |
| 401 | template-text | user | Appended to Claude Code's default system prompt — you don't need to repeat basic behavior. |
