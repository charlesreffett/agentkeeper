# Main — native menus, dialogs, notifications

63 strings in 3 files. [Back to index](README.md)

## `apps/desktop/src/main/app-updater.ts` (3)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 11 | script | user | Updates are only available in installed builds. |
| 48 | error | user | No application update is available |
| 54 | error | user | The application update has not finished downloading |

## `apps/desktop/src/main/index.ts` (20)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 69 | native-dialog | user | A JavaScript error occurred in the main process |
| 99 | native-dialog | user | Cancel |
| 99 | native-dialog | user | Open in browser |
| 103 | native-dialog | user | Open external link? |
| 104 | native-dialog | user | Open ${…} in your browser? |
| 130 | prop:error | user | invalid JSON |
| 132 | prop:error | user | Unpacked plugins must be loaded and reviewed in AgentKeeper Settings |
| 138 | prop:error | user | unknown command: ${…} |
| 157 | prop:label | user | View |
| 163 | prop:label | user | Actual Size |
| 164 | prop:label | user | Zoom In |
| 166 | prop:label | user | Zoom In |
| 167 | prop:label | user | Zoom Out |
| 232 | native-dialog | user | AgentKeeper could not load |
| 314 | prop:label | user | ● Voice active |
| 317 | prop:label | user | Stop Voice Conversation |
| 328 | prop:label | user | Check for Updates… |
| 359 | script | user | Copyright © 2024 |
| 418 | native-dialog | user | AgentKeeper could not start |
| 419 | native-dialog | user | The application failed during startup.⏎⏎${…} |

## `apps/desktop/src/main/ipc.ts` (40)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 124 | prop:title | user | Open Project |
| 128 | prop:title | user | Open Project |
| 145 | error | user | Unauthorized plugin IPC sender |
| 219 | error | user | Project name is required |
| 221 | error | user | Source folder must be a directory |
| 249 | error | user | Directory already exists: ${…} |
| 883 | error | user | Plugin developer mode is disabled |
| 885 | native-dialog | user | Cancel |
| 885 | native-dialog | user | Install |
| 886 | native-dialog | user | Load mutable unpacked plugin? |
| 886 | native-dialog | user | Install untrusted plugin? |
| 888 | native-dialog | user | Unpacked plugin files are unsigned development inputs and may change after you review them. |
| 889 | native-dialog | user | Plugins are unsigned. Confirm the exact package shown in AgentKeeper before installing. |
| 890 | native-dialog | user | The plugin still runs within the normal sandbox, permission grants, quotas, and broker enforcement. The nativeProcess permission is a sandbox escape. |
| 892 | error | user | Plugin installation cancelled |
| 907 | error | user | Developer mode must be a boolean |
| 910 | native-dialog | user | Cancel |
| 910 | native-dialog | user | Enable developer mode |
| 911 | native-dialog | user | Enable plugin developer mode? |
| 912 | native-dialog | user | Unpacked plugin files are mutable, unsigned development inputs. |
| 913 | native-dialog | user | Files may change after review. Each initial load and authority change still requires permission review and native confirmation. |
| 931 | error | user | Enable plugin developer mode in Settings before loading unpacked plugins |
| 1020 | error | user | No update available for plugin ${…} |
| 1033 | error | user | Provider not available |
| 1114 | error | user | The original conversation is unavailable. |
| 1116 | error | user | Open the existing tracked session instead. |
| 1130 | error | user | Only completed solo conversations can be reopened. |
| 1215 | error | user | Session ${…} not found |
| 1242 | error | user | No SDK session ID for agent ${…} |
| 1244 | error | user | No persisted session for agent ${…} |
| 1437 | error | user | File search is limited to registered projects and their worktrees. |
| 1471 | error | user | Plan "${…}" not found. |
| 1494 | error | user | Retention must be a positive whole number of days or null |
| 1656 | prop:detail | user | API key configured. |
| 1658 | prop:detail | user | Relies on the binary’s own login. |
| 1683 | error | user | Unknown secret field '${…}' for harness '${…}' |
| 1690 | error | user | Unknown secret field '${…}' for harness '${…}' |
| 1698 | error | user | ${…} does not provide an authentication action. |
| 1711 | prop:title | user | Session complete |
| 1740 | error | user | Main window is still active |
