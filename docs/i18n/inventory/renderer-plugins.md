# Renderer — plugin host views

133 strings in 6 files. [Back to index](README.md)

## `apps/desktop/src/renderer/src/views/plugins/plugin-view-policy.ts` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 7 | script | user | script-src data: |
| 9 | script | user | img-src data: blob: |
| 10 | script | user | font-src data: |

## `apps/desktop/src/renderer/src/views/plugins/PluginInstallModal.vue` (18)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 24 | script | user | Read and create work items |
| 25 | script | user | Store credentials in the OS keychain |
| 26 | script | user | Register slash commands in sessions |
| 27 | script | user | Add plugin routes and navigation |
| 28 | script | user | Run tasks in the background |
| 29 | script | user | Make outbound network requests |
| 30 | script | user | Execute arbitrary programs with your user permissions |
| 31 | script | user | Read the environment variables declared below |
| 39 | template-text | user | Install Plugin |
| 40 | template-text | user | Review the permissions requested by |
| 41 | template-text | user | v |
| 42 | template-text | user | before installing. |
| 51 | template-text | user | No special permissions requested. |
| 55 | template-text | user | Permissions |
| 71 | template-text | user | Network allowlist |
| 84 | template-text | user | Environment variables |
| 90 | template-text | user | Cancel |
| 91 | template-text | user | Install |

## `apps/desktop/src/renderer/src/views/plugins/PluginSettingsForm.vue` (7)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 51 | template-text | user | Settings |
| 54 | template-text | user | This plugin has no configurable settings. |
| 79 | template-text | user | Enabled |
| 127 | template-text | user | Cancel |
| 129 | template-expr | user | Saving… |
| 129 | template-expr | user | Save |
| 133 | template-text | user | Close |

## `apps/desktop/src/renderer/src/views/plugins/PluginsView.vue` (73)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 104 | toast | user | Plugin updated and disabled |
| 104 | toast | user | Its requested access changed. Review the new permissions to continue using it. |
| 113 | toast | user | Plugin permissions approved |
| 165 | script | user | Read and create work items |
| 166 | script | user | Store credentials in the OS keychain |
| 167 | script | user | Register slash commands in sessions |
| 168 | script | user | Add plugin routes and navigation |
| 169 | script | user | Run tasks in the background |
| 170 | script | user | Make outbound network requests |
| 171 | script | user | Execute arbitrary programs with your user permissions |
| 172 | script | user | Read declared environment variables |
| 377 | template-text | user | Plugins |
| 378 | template-text | user | installed · |
| 378 | template-text | user | active |
| 382 | template-text | user | Search plugins |
| 387 | attr:placeholder | user | Search plugins |
| 393 | template-text | user | Developer mode |
| 399 | template-text | user | Load unpacked |
| 400 | template-text | user | Install from AKP |
| 412 | template-text | user | Install from AKP |
| 413 | template-text | user | Paste a URL to a plugin update manifest, or browse for a |
| 414 | template-text | user | file on your computer. |
| 422 | attr:placeholder | user | https://example.com/my-plugin/update-manifest.json |
| 427 | template-text | user | Browse… |
| 438 | template-text | user | Only install plugins from sources you trust. Plugins run with access to your sessions, secrets, and file system. |
| 443 | template-text | user | Cancel |
| 445 | template-expr | user | Loading… |
| 445 | template-expr | user | Continue |
| 455 | template-text | user | v |
| 463 | template-text | user | This plugin requests no special permissions. |
| 467 | template-text | user | Permissions requested |
| 481 | template-text | user | Network access |
| 495 | template-text | user | Deny |
| 497 | template-expr | user | Installing… |
| 497 | template-expr | user | Install |
| 507 | template-text | user | Developer mode is enabled. Unpacked files are mutable and unsigned, and may change after review. |
| 512 | template-text | user | No unpacked plugin directories are active. |
| 514 | template-text | user | Loading plugins… |
| 521 | template-text | user | No plugins installed. Click |
| 522 | template-text | user | Install from AKP |
| 522 | template-text | user | to add a packaged plugin, or |
| 523 | template-text | user | Load unpacked |
| 523 | template-text | user | to point at a local directory during development. |
| 529 | template-text | user | No plugins match “ |
| 560 | template-text | user | v |
| 574 | template-text | user | Action required |
| 579 | template-text | user | Update available |
| 591 | template-text | user | Permissions: |
| 624 | template-text | user | View on GitHub |
| 630 | template-text | user | Settings |
| 637 | template-expr | user | Review permissions… |
| 637 | template-expr | user | Disable |
| 637 | template-expr | user | Enable |
| 644 | template-text | user | Remove… |
| 660 | template-text | user | Remove plugin? |
| 661 | template-text | user | This will uninstall |
| 662 | template-text | user | and remove all associated files. This cannot be undone. |
| 667 | template-text | user | Cancel |
| 668 | template-text | user | Remove |
| 679 | template-text | user | Update plugin? |
| 681 | template-text | user | Update from |
| 682 | template-text | user | v |
| 682 | template-text | user | to |
| 683 | template-text | user | v |
| 691 | template-text | user | Cancel |
| 692 | template-text | user | Update |
| 704 | template-text | user | Review changed plugin access |
| 707 | template-text | user | was updated but remains disabled until you approve its new access. |
| 713 | template-text | user | New permissions |
| 722 | template-text | user | New network origins |
| 726 | template-text | user | New environment variables |
| 731 | template-text | user | Keep disabled |
| 735 | template-text | user | Approve and enable |

## `apps/desktop/src/renderer/src/views/plugins/PluginView.vue` (13)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 147 | script | user | Provider not available |
| 195 | error | user | Provider not available |
| 196 | error | user | Provider does not have UI permission |
| 202 | error | user | Provider view not available |
| 215 | script | user | Provider view did not finish loading. Retry to load it again. |
| 252 | script | user | /plugin/${…}/${…} |
| 289 | script | user | /sessions/${…} |
| 317 | script | user | Provider not available |
| 338 | script | user | Provider view not available |
| 350 | template-text | user | Loading provider… |
| 353 | template-text | user | Provider not available |
| 355 | template-text | user | Retry |
| 366 | attr:title | user | Plugin view |

## `apps/desktop/src/renderer/src/views/plugins/WorkItemSessionModal.vue` (19)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 66 | script | user | Work on ${…}: ${…} |
| 74 | error | user | Enter a branch name for the worktree |
| 85 | error | user | Select an agency |
| 88 | script | user | /sessions/${…} |
| 93 | script | user | /sessions/${…} |
| 103 | template-text | user | Start session |
| 107 | template-text | user | Project |
| 107 | template-text | user | Select project… |
| 108 | template-text | user | Model or agency |
| 109 | template-text | user | Initial prompt |
| 110 | template-text | user | Effort |
| 111 | template-text | user | Harness models are unavailable. |
| 112 | template-text | user | The selected harness cannot run agencies. Choose an agency-capable harness from the Models tab first. |
| 113 | template-text | user | Create git worktree |
| 113 | attr:placeholder | user | Branch name |
| 116 | template-text | user | Cancel |
| 116 | template-expr | user | Starting… |
| 116 | template-expr | user | Start agency |
| 116 | template-expr | user | Start session |
