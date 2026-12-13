# Renderer — app shell, router, sidebar, dialogs

93 strings in 6 files. [Back to index](README.md)

## `apps/desktop/src/renderer/src/App.vue` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 41 | toast | user | Plugin installed |
| 44 | toast | user | Plugin installation failed |
| 62 | toast | user | Could not review plugin package |

## `apps/desktop/src/renderer/src/components/BranchSwitcher.vue` (26)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 67 | prop:label | user | Default |
| 68 | prop:label | user | Pinned |
| 69 | prop:label | user | Recent |
| 105 | toast ⚠︎ | user | git pull succeeded |
| 108 | toast ⚠︎ | user | git pull failed |
| 119 | toast ⚠︎ | user | git push succeeded |
| 122 | toast ⚠︎ | user | git push failed |
| 148 | toast | user | Branch ${…} already exists |
| 153 | toast | user | Created and switched to ${…} |
| 156 | toast | user | A session is running in this project — stop it before switching branches. |
| 158 | toast | user | Failed to create branch |
| 187 | template-text | user | Pull |
| 194 | template-text | user | Commit… |
| 203 | template-text | user | Push |
| 211 | template-text | user | New Branch… |
| 220 | attr:placeholder | user | Branch name… |
| 250 | template-text | user | default |
| 256 | bind:title | user | Checked out in ${…} |
| 257 | template-text | user | +worktree |
| 263 | attr:title | user | Ahead/behind upstream, as of last fetch |
| 273 | bind:title | user | Unpin |
| 273 | bind:title | user | Pin |
| 282 | template-text | user | No branches |
| 292 | template-expr | user | Hide |
| 292 | template-expr | user | Show |
| 292 | template-text | user | worktree |

## `apps/desktop/src/renderer/src/components/ExecutionTargetPicker.vue` (24)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 66 | script | user | Harness defaults |
| 88 | script | user | Models |
| 103 | script | user | ${…} ${…} ${…} roles |
| 171 | bind:label | user | Model or agency |
| 171 | bind:label | user | Model |
| 183 | template-text | user | roles |
| 191 | template-text | user | Models |
| 192 | template-text | user | Agencies |
| 199 | attr:placeholder | user | Search models |
| 201 | template-text | user | Switching sends the original request and recent chat text to the new harness. |
| 203 | template-text | user | Confirming a switch resumes the paused turn. |
| 204 | template-text | user | Permissions · |
| 216 | template-text | user | Refreshing models… |
| 217 | template-text | user | Refresh failed: |
| 219 | template-text | user | Searching model catalogs… |
| 223 | template-text | user | Default |
| 227 | template-text | user | No matching models across any harness |
| 229 | template-text | user | Loading models… |
| 234 | template-text | user | Default |
| 239 | template-text | user | No models |
| 246 | attr:placeholder | user | Search agencies |
| 249 | template-text | user | Agencies run their assigned roles and models. Session-level model controls won’t apply. |
| 252 | template-text | user | roles |
| 255 | template-text | user | No matching agencies |

## `apps/desktop/src/renderer/src/components/ModelPicker.vue` (7)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 87 | script | user | Other |
| 151 | attr:placeholder | user | Search or type a model id… |
| 171 | bind:title | user | ${…} — unavailable |
| 184 | template-text | user | Refreshing models… |
| 185 | template-text | user | Refresh failed: |
| 227 | template-text | user | Use |
| 233 | template-text | user | No models |

## `apps/desktop/src/renderer/src/components/ProjectManagerDialog.vue` (19)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 57 | script | user | Failed to create project |
| 72 | script | user | Failed to rename project |
| 79 | native-dialog | user | Remove "${…}" from AgentKeeper? Files on disk are untouched. |
| 88 | template-text | user | Manage projects |
| 95 | template-text | user | Open local project |
| 99 | template-text | user | New project |
| 110 | template-text | user | Project name |
| 114 | attr:placeholder | user | my-project |
| 117 | template-text | user | Folder: |
| 120 | template-text | user | Parent folder |
| 126 | attr:placeholder | user | Choose a folder… |
| 129 | template-text | user | Browse… |
| 136 | template-expr | user | Creating… |
| 136 | template-expr | user | Create project |
| 142 | template-text | user | No projects yet. Open or create one to get started. |
| 168 | template-text | user | Save |
| 169 | template-text | user | Cancel |
| 174 | attr:title | user | Rename |
| 181 | attr:title | user | Remove |

## `apps/desktop/src/renderer/src/components/Sidebar.vue` (14)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 75 | prop:label | user | Sessions |
| 76 | prop:label | user | Planner |
| 80 | prop:label | user | Agencies |
| 81 | prop:label | user | Roles |
| 82 | prop:label | user | Skills |
| 83 | prop:label | user | Commands |
| 118 | script ⚠︎ | user | this harness |
| 130 | script | user | Usage · no plan limits reported for ${…} |
| 131 | script ⚠︎ | user | , over pace |
| 132 | script | user | Usage · ${…} ${…} limit ${…}% used${…} |
| 241 | template-text | user | Usage |
| 248 | attr:tooltip | user | Settings |
| 249 | attr:aria-label | user | Settings |
| 255 | template-text | user | Settings |
