# Plugin — Jira

146 strings in 5 files. [Back to index](README.md)

## `plugins/jira/manifest.json` (4)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 7 | manifest:description | user | Jira work items via the Atlassian REST API |
| 40 | manifest:navigation.label | user | Jira |
| 49 | manifest:settings.label | user | Jira |
| 52 | manifest:settings.group | user | Integrations |

## `plugins/jira/renderer/index.ts` (86)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 36 | script | user | Provider not available |
| 49 | script | user | Loading Jira issues… |
| 73 | script | user | Projects |
| 74 | script | user | All projects |
| 78 | script | user | ${…} of ${…} issues · ${…} points |
| 78 | script | user | Issues |
| 79 | script | user | Search issues |
| 81 | script | user | All issues |
| 81 | script | user | Assigned |
| 81 | script | user | Has session |
| 81 | script | user | High priority |
| 82 | script | user | No grouping |
| 82 | script | user | Group by status |
| 82 | script | user | Group by priority |
| 82 | script | user | Group by type |
| 82 | script | user | Group by assignee |
| 83 | script | user | Create ticket |
| 87 | script | user | Key |
| 87 | script | user | Title |
| 87 | script | user | Status |
| 87 | script | user | Priority |
| 87 | script | user | Points |
| 87 | script | user | Assignee |
| 89 | script | user | No issues match these filters. |
| 91 | script | user | No priority |
| 91 | script | user | No type |
| 91 | script | user | Unassigned |
| 96 | script | user | Has AgentKeeper session |
| 97 | script | user | Unassigned |
| 105 | script | user | Create Jira ticket |
| 107 | script | user | Brief issue summary |
| 108 | script | user | Task |
| 108 | script | user | Story |
| 108 | script | user | Bug |
| 108 | script | user | Sub-task |
| 109 | script | user | Highest |
| 109 | script | user | High |
| 109 | script | user | Medium |
| 109 | script | user | Low |
| 109 | script | user | Lowest |
| 109 | script | user | No priority |
| 110 | script | user | Description (optional) |
| 111 | script | user | Project |
| 111 | script | user | Issue type |
| 111 | script | user | Priority |
| 112 | script | user | Summary |
| 112 | script | user | Description |
| 113 | script | user | Cancel |
| 113 | script | user | Create |
| 120 | script | user | Loading work item… |
| 122 | error ⚠︎ | user | not found |
| 124 | script | user | ← Issues |
| 124 | script | user | Start session |
| 125 | script | user | Open active session |
| 125 | script | user | Open session |
| 126 | script | user | No priority |
| 126 | script | user | Unassigned |
| 126 | script | user | ${…} points |
| 126 | script | user | Parent ${…} |
| 127 | script | user | Description |
| 127 | script | user | *No description.* |
| 129 | script | user | Status transitions |
| 129 | script | user | No transitions available. |
| 130 | script | user | Add a comment… |
| 130 | script | user | Comment |
| 135 | script | user | Loading Jira projects… |
| 148 | script | user | Plugin settings |
| 148 | script | user | Jira projects |
| 148 | script | user | Jira has ${…} projects available. Select the projects AgentKeeper should import and display. |
| 149 | script | user | ${…} of ${…} selected |
| 149 | script | user | Saving… |
| 149 | script | user | Save selection |
| 150 | script | user | Search projects |
| 155 | script | user | Project selection saved. |
| 159 | script | user | Jira site URL |
| 160 | script | user | Atlassian account email |
| 161 | script | user | Jira API token |
| 161 | script | user | Using token stored in OS keychain |
| 161 | script | user | Create one at id.atlassian.net/manage/api-tokens |
| 162 | script | user | Create an Atlassian API token ↗ |
| 163 | script | user | Test connection |
| 163 | script | user | Save connection |
| 164 | script | user | Connected as ${…}. |
| 165 | script | user | Connection settings saved. |
| 171 | script | user | No projects match your search. |
| 177 | script | user | No AgentKeeper project |

## `plugins/jira/src/index.ts` (23)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 50 | prop:label | user | List Jira work items |
| 55 | prop:label | user | Get Jira project selection |
| 65 | script | user | Jira authentication failed. Check the site URL, email, and API token below. |
| 66 | script | user | Jira could not list projects. Check the connection settings. |
| 84 | prop:label | user | Select Jira projects |
| 88 | error | user | Invalid project selection |
| 92 | error | user | Invalid AgentKeeper project mapping |
| 106 | prop:label | user | Test Jira connection |
| 117 | error | user | Enter a valid Jira site URL, account email, and API token. |
| 124 | prop:label | user | Save Jira connection |
| 132 | error | user | Enter a valid Jira site URL, account email, and API token. |
| 150 | prop:label | user | Get Jira work item |
| 155 | prop:label | user | Update Jira work item status |
| 163 | prop:label | user | Get Jira work item transitions |
| 168 | prop:label | user | Transition Jira work item |
| 171 | error | user | Invalid Jira transition |
| 178 | prop:label | user | Comment on Jira work item |
| 181 | error | user | Invalid Jira comment |
| 187 | prop:label | user | Create Jira work item |
| 190 | error | user | Project and summary are required |
| 192 | error | user | Select a configured Jira project |
| 203 | prop:label | user | List Jira projects |
| 208 | prop:label | user | Count Jira board issues |

## `plugins/jira/src/jira-cli.ts` (31)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 19 | script | user | Backlog |
| 20 | script | user | Open |
| 21 | script | user | In Progress |
| 22 | script | user | In Review |
| 23 | script | user | Done |
| 24 | script | user | Closed |
| 54 | error | user | Add your Jira site URL, email, and API token in Jira settings. |
| 66 | error | user | Jira API ${…}: ${…} |
| 73 | error | user | Add your Jira site URL, email, and API token in Jira settings. |
| 227 | script | user | Task |
| 248 | script | user | project = "${…}" |
| 248 | script | user | statusCategory != Done |
| 356 | script | user | Rank |
| 356 | script | user | Development |
| 356 | script | user | Sprint |
| 356 | script | user | Story Points |
| 356 | script | user | Story point estimate |
| 357 | script | user | Epic Link |
| 357 | script | user | Parent Link |
| 357 | script | user | Flagged |
| 386 | script | user | project = "${…}" |
| 386 | script | user | statusCategory != Done |
| 407 | script | user | /rest/api/3/issue/${…}/transitions |
| 414 | error | user | Jira transition not available: ${…} |
| 415 | script | user | /rest/api/3/issue/${…}/transitions |
| 424 | script | user | To Do |
| 424 | script | user | Open |
| 424 | script | user | Reopen |
| 458 | error | user | No transitions are available from the current status. This issue may need to be moved onto the board in Jira first. |
| 462 | error | user | No direct path to '${…}'. Available: ${…}. If '${…}' is reachable via an intermediate step, transition to an available status first. |
| 467 | script | user | /rest/api/3/issue/${…}/comment |

## `plugins/jira/src/jira-provider.ts` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 16 | script | user | Jira |
| 58 | error | user | No Jira project key configured — add a mapping in Jira settings. |
