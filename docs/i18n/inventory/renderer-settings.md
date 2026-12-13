# Renderer — settings

329 strings in 12 files. [Back to index](README.md)

## `apps/desktop/src/renderer/src/components/settings/ColorField.vue` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 26 | template-text | user | color picker |
| 36 | bind:aria-label | user | ${…} hex value |

## `apps/desktop/src/renderer/src/components/settings/ThemePreview.vue` (14)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 13 | script | user | ${…}px |
| 22 | attr:aria-label | user | Theme preview |
| 27 | template-text | user | Sessions |
| 28 | template-text | user | Planner |
| 29 | template-text | user | Agencies |
| 34 | template-text | user | feat/theme-engine |
| 35 | template-text | user | running |
| 38 | template-text | user | Updated the token derivation and added tests. |
| 39 | template-text | user | 3 files changed · |
| 43 | template-text | user | Approve |
| 44 | template-text | user | Cancel |
| 45 | template-text | user | Hover |
| 46 | template-text | user | Needs review |
| 47 | template-text | user | Exit 1 |

## `apps/desktop/src/renderer/src/components/settings/UsageRetentionSection.vue` (18)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 9 | prop:label ⚠︎ | user | 30 days |
| 10 | prop:label ⚠︎ | user | 90 days |
| 11 | prop:label ⚠︎ | user | 1 year |
| 12 | prop:label | user | Forever |
| 40 | native-dialog | user | Usage from ${…} to ${…} will be hidden now and permanently deleted in 7 days.⏎⏎ |
| 41 | native-dialog | user | Raise the setting again before then to keep it. After deletion, usage whose transcripts are gone  |
| 42 | native-dialog | user | (Claude Code removes transcripts after 30 days by default) cannot be rebuilt. |
| 47 | toast | user | Usage retention lowered |
| 47 | toast | user | Usage retention updated |
| 56 | template-text | user | Usage history |
| 57 | template-text | user | How long the Usage view keeps token and cost history. Harness transcripts are read in place; only the totals are stored, a few MB per 90 days. |
| 63 | template-text | user | Keep usage history |
| 65 | template-text | user | Oldest stored usage: |
| 66 | template-text | user | No usage stored yet |
| 71 | template-text | user | Usage from |
| 72 | template-text | user | to |
| 72 | template-text | user | is hidden and will be deleted on |
| 72 | template-text | user | . Raise the setting before then to keep it. |

## `apps/desktop/src/renderer/src/views/settings/AppearanceSettingsView.vue` (79)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 29 | prop:label | user | System |
| 30 | prop:label | user | Light |
| 31 | prop:label | user | Dark |
| 67 | prop:label | user | Success |
| 67 | prop:hint | user | Running and completed states |
| 68 | prop:label | user | Warning |
| 68 | prop:hint | user | Drafts, attention, and caveats |
| 69 | prop:label | user | Info |
| 69 | prop:hint | user | Neutral status and badges |
| 70 | prop:label | user | Error |
| 70 | prop:hint | user | Failures and destructive actions |
| 71 | prop:label | user | Highlight |
| 71 | prop:hint | user | Completed plans and delegated work |
| 72 | prop:label | user | Diff added |
| 72 | prop:hint | user | Added lines and files |
| 73 | prop:label | user | Diff removed |
| 73 | prop:hint | user | Removed lines and files |
| 97 | toast | user | ${…} theme copied |
| 97 | toast | user | Light |
| 97 | toast | user | Dark |
| 99 | toast | user | Could not copy to the clipboard |
| 108 | toast | user | Not an AgentKeeper theme |
| 108 | toast | user | Theme strings start with agentkeeper-theme-v1: |
| 113 | toast | user | Imported a ${…} theme into the ${…} slot |
| 125 | attr:title | user | Appearance |
| 125 | attr:description | user | Choose how AgentKeeper looks on this device. |
| 127 | template-text | user | Color scheme |
| 128 | attr:aria-label | user | Color scheme |
| 148 | template-text | user | Theme |
| 149 | template-text | user | Light and dark each keep their own theme. System switches between them. |
| 153 | template-text | user | Light theme |
| 154 | template-text | user | Dark theme |
| 162 | template-text | user | Preset |
| 165 | template-text | user | Custom |
| 169 | template-text | user | Accent |
| 169 | template-text | user | Focus rings, primary actions, and highlights. |
| 170 | attr:label | user | Accent |
| 173 | template-text | user | Background |
| 173 | template-text | user | Surfaces, sidebar, and borders are derived from this. |
| 174 | attr:label | user | Background |
| 177 | template-text | user | Foreground |
| 178 | attr:label | user | Foreground |
| 181 | template-text | user | Contrast |
| 181 | template-expr | user | Raised to at least 85 while your system’s Increase contrast setting is on. |
| 181 | template-expr | user | How strongly surfaces and secondary text separate from the background. |
| 191 | template-text | user | UI font |
| 195 | template-text | user | Custom… |
| 200 | attr:aria-label | user | Custom UI font family |
| 201 | attr:placeholder | user | e.g. Avenir, sans-serif |
| 209 | template-text | user | Code font |
| 210 | attr:placeholder | user | Default (system monospace) |
| 215 | template-text | user | Status colors |
| 217 | template-expr | user | ${…} customized |
| 217 | template-expr | user | Automatic |
| 218 | template-text | user | Show |
| 219 | template-text | user | Hide |
| 221 | template-text | user | Automatic colors are adjusted to stay readable on your background. Custom colors are used exactly as chosen. |
| 227 | template-expr | user | Low contrast against the background |
| 235 | template-text | user | Use automatic |
| 244 | template-text | user | Import |
| 245 | template-text | user | Copy theme |
| 246 | template-text | user | Reset |
| 251 | attr:aria-label | user | Theme string |
| 252 | attr:placeholder | user | agentkeeper-theme-v1:… |
| 256 | template-text | user | Apply |
| 263 | template-text | user | Text size |
| 266 | template-text | user | UI font size |
| 266 | template-text | user | Scales the whole interface. Default |
| 266 | template-text | user | px. |
| 268 | template-text | user | px |
| 272 | template-text | user | Code font size |
| 272 | template-text | user | Code blocks and the terminal. Default |
| 272 | template-text | user | px. |
| 274 | template-text | user | px |
| 281 | template-text | user | Window |
| 284 | template-text | user | Translucent sidebar |
| 284 | template-text | user | Let the desktop show through the sidebar. |
| 288 | template-text | user | Pointer cursors |
| 288 | template-text | user | Show a hand cursor over buttons and links. Off matches native desktop apps. |

## `apps/desktop/src/renderer/src/views/settings/DataSettingsView.vue` (21)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 22 | script ⚠︎ | user | app settings |
| 22 | script ⚠︎ | user | project definitions |
| 22 | script ⚠︎ | user | global definitions |
| 23 | native-dialog | user | Permanently reset ${…}? This cannot be undone. |
| 31 | script ⚠︎ | user | app settings |
| 31 | script ⚠︎ | user | project definitions |
| 31 | script ⚠︎ | user | global definitions |
| 32 | script | user | Cleared: ${…}. Errors: ${…} |
| 32 | script | user | Cleared: ${…}. Restart AgentKeeper to pick up all changes. |
| 44 | attr:title | user | Data & Reset |
| 44 | attr:description | user | Usage history retention, and resetting application or project configuration. |
| 48 | template-text | user | Danger zone |
| 48 | template-text | user | Worktrees and agent CLI state are never removed. |
| 50 | template-text | user | App settings |
| 50 | template-text | user | Restore model, effort, appearance, and application preferences. |
| 51 | template-text | user | Project definitions |
| 51 | template-text | user | /.agentkeeper/ |
| 52 | template-text | user | Global definitions |
| 52 | template-text | user | ~/.agentkeeper/ |
| 54 | template-expr | user | Resetting… |
| 54 | template-expr | user | Reset selected |

## `apps/desktop/src/renderer/src/views/settings/GeneralSettingsView.vue` (50)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 25 | script | user | ${…}+Enter |
| 25 | script | user | Command |
| 25 | script | user | Control |
| 55 | toast | user | General settings saved |
| 69 | attr:title | user | General |
| 69 | attr:description | user | Set defaults for sessions, notifications, and message sending. |
| 73 | template-text | user | Session defaults |
| 76 | template-text | user | Use worktree by default |
| 76 | template-text | user | Run new sessions in isolated git worktrees. |
| 77 | attr:aria-label | user | Use worktree by default |
| 80 | template-text | user | Switch branches without warning |
| 80 | template-text | user | Carry uncommitted changes across branch switches without prompting. |
| 81 | attr:aria-label | user | Switch branches without warning |
| 84 | template-text | user | Auto-delete old sessions |
| 84 | template-text | user | Remove inactive persisted sessions during startup and shutdown. |
| 85 | attr:aria-label | user | Auto-delete old sessions |
| 88 | template-text | user | Session age limit |
| 88 | template-text | user | Sessions inactive longer than this can be deleted. |
| 90 | template-text | user | 1 day |
| 90 | template-text | user | 3 days |
| 90 | template-text | user | 7 days |
| 90 | template-text | user | 14 days |
| 90 | template-text | user | 21 days |
| 90 | template-text | user | 30 days |
| 90 | template-text | user | Never |
| 97 | template-text | user | Notifications |
| 100 | template-text | user | Session notifications |
| 100 | template-text | user | Choose how AgentKeeper alerts you when work completes. |
| 102 | template-text | user | Desktop notification + sound |
| 102 | template-text | user | Desktop notification only |
| 102 | template-text | user | Sound only |
| 102 | template-text | user | In-app toast only |
| 102 | template-text | user | Disabled |
| 106 | template-text | user | Notification sound |
| 106 | template-text | user | Preview the sound used for completed sessions. |
| 107 | attr:aria-label | user | Notification sound |
| 107 | template-text | user | Preview |
| 113 | template-text | user | Message sending |
| 115 | template-text | user | Suggested replies |
| 115 | template-text | user | Use one additional request through the session's configured harness after each reply. Never calls vendor-private prediction endpoints. |
| 117 | template-text | user | Default delivery while an agent is working |
| 119 | template-text | user | While the agent is working |
| 120 | template-text | user | Enter uses the primary action. |
| 120 | template-text | user | uses the other action. Shift+Enter starts a new line. |
| 124 | template-text | user | Queue |
| 128 | template-text | user | Steer |
| 136 | template-text | user | Loading settings… |
| 140 | template-text | user | Discard |
| 141 | template-expr | user | Saving… |
| 141 | template-expr | user | Save |

## `apps/desktop/src/renderer/src/views/settings/McpSettingsPanel.vue` (29)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 67 | script | user | Name is required. |
| 70 | script | user | Command is required for stdio servers. |
| 72 | script | user | URL is required for http/sse servers. |
| 115 | prop:label | user | stdio — subprocess |
| 116 | prop:label | user | http — streaming HTTP |
| 117 | prop:label | user | sse — Server-Sent Events |
| 124 | template-text | user | MCP Servers |
| 125 | template-text | user | External MCP servers available to sessions. Toggle individual servers when starting a session — or mark one as "enabled by default" to pre-check it automatically. |
| 146 | template-text | user | default on |
| 159 | template-text | user | Edit |
| 163 | template-text | user | Remove |
| 168 | template-text | user | No MCP servers configured yet. |
| 174 | template-expr | user | Edit server |
| 174 | template-expr | user | Add server |
| 178 | template-text | user | Name |
| 182 | attr:placeholder | user | e.g. caveman-shrink |
| 187 | template-text | user | Type |
| 200 | template-text | user | Command |
| 204 | attr:placeholder | user | e.g. npx |
| 209 | template-text | user | Arguments |
| 209 | template-text | user | (space-separated) |
| 213 | attr:placeholder | user | e.g. -y caveman-mcp-server |
| 222 | template-text | user | URL |
| 226 | attr:placeholder | user | e.g. http://localhost:3100/mcp |
| 238 | template-text | user | Enable by default for new sessions |
| 248 | template-expr | user | Save changes |
| 248 | template-expr | user | Add server |
| 253 | template-text | user | Cancel |
| 263 | template-text | user | + Add MCP server |

## `apps/desktop/src/renderer/src/views/settings/McpSettingsView.vue` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 5 | attr:title | user | MCP Servers |
| 5 | attr:description | user | Manage external tools available to sessions. |

## `apps/desktop/src/renderer/src/views/settings/ModelsSettingsView.vue` (32)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 84 | toast | user | Authentication completed |
| 86 | toast | user | Could not authenticate |
| 123 | toast | user | Models and harnesses saved |
| 125 | toast | user | Could not save models and harnesses |
| 141 | attr:title | user | Models & Harnesses |
| 141 | attr:description | user | Choose how AgentKeeper runs new sessions and authenticates agent tools. |
| 144 | template-text | user | New session defaults |
| 147 | template-text | user | Harness and model |
| 147 | template-text | user | Used initially for new sessions and overridable in the composer. |
| 151 | template-text | user | Default effort |
| 151 | template-text | user | Thinking budget used for new sessions. |
| 166 | template-text | user | Available harnesses |
| 171 | template-expr | user | Available |
| 171 | template-expr | user | Unavailable |
| 172 | template-expr | user | Authenticating… |
| 172 | template-expr | user | Authenticated |
| 172 | template-expr | user | Authenticate |
| 175 | bind:for | user | harness-binary-${…} |
| 175 | template-text | user | Binary executable |
| 175 | template-text | user | for |
| 176 | bind:placeholder | user | Auto-detect ${…} |
| 183 | template-text | user | configuration |
| 183 | template-text | user | Harness-specific values and credentials. |
| 186 | bind:for | user | harness-${…} |
| 189 | template-text | user | Enabled |
| 190 | bind:placeholder | user | Stored — enter to replace |
| 192 | template-text | user | Stored in the OS keychain. |
| 192 | template-text | user | Remove |
| 197 | template-text | user | Loading models and harnesses… |
| 199 | template-text | user | Discard |
| 199 | template-expr | user | Saving… |
| 199 | template-expr | user | Save |

## `apps/desktop/src/renderer/src/views/settings/RemoteSettingsView.vue` (2)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 7 | attr:title | user | Remote |
| 7 | attr:description | user | Connect companion devices to this AgentKeeper host. |

## `apps/desktop/src/renderer/src/views/settings/UpdatesSettingsView.vue` (47)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 17 | script | user | Native installer |
| 18 | script ⚠︎ | user | npm global |
| 19 | script ⚠︎ | user | pnpm global |
| 20 | script | user | Bun global |
| 21 | script | user | Homebrew |
| 22 | script | user | Unrecognized install |
| 32 | script | user | Not installed |
| 33 | script | user | ${…} available |
| 34 | script | user | Up to date |
| 35 | script | user | Couldn’t check for updates: ${…} |
| 36 | script | user | No release feed; its updater checks when run |
| 37 | script | user | Not checked yet |
| 37 | script | user | Automatic checks are off |
| 48 | toast | user | Command copied |
| 57 | attr:title | user | Updates |
| 57 | attr:description | user | Keep AgentKeeper and the harness CLIs it drives current. |
| 59 | template-text | user | AgentKeeper |
| 62 | template-text | user | Version |
| 65 | template-text | user | Checking for updates… |
| 66 | template-text | user | Version |
| 66 | template-text | user | is available. |
| 67 | template-text | user | Downloading |
| 68 | template-text | user | Version |
| 68 | template-text | user | is ready to install. |
| 69 | template-text | user | AgentKeeper is up to date. |
| 70 | template-expr | user | Update check failed. |
| 71 | template-text | user | Updates are checked shortly after startup. |
| 74 | template-text | user | Download update |
| 75 | template-text | user | Restart and install |
| 76 | template-text | user | Check for updates |
| 83 | template-text | user | Harnesses |
| 84 | template-text | user | Each CLI updates through whatever installed it. Running turns finish on the version they started with. |
| 89 | template-text | user | Update all |
| 90 | template-expr | user | Checking… |
| 90 | template-expr | user | Check now |
| 97 | template-text | user | Check for harness updates automatically |
| 98 | template-text | user | Looks up the latest release on the npm registry, Homebrew, or the CLI’s own feed every few hours. |
| 100 | template-text | user | Last checked |
| 103 | attr:aria-label | user | Check for harness updates automatically |
| 125 | template-expr | user | Updating… |
| 125 | template-expr | user | Update |
| 125 | template-expr | user | Run updater |
| 131 | bind:aria-label | user | Copy update command for ${…} |
| 133 | template-text | user | Installed at |
| 134 | template-text | user | by a tool AgentKeeper doesn’t recognize. Update it the way you installed it. |
| 138 | template-text | user | Last update failed: |
| 144 | template-text | user | Loading update information… |

## `apps/desktop/src/renderer/src/views/settings/VoiceSettingsView.vue` (33)

| Line | Kind | Audience | String |
| ---: | --- | --- | --- |
| 49 | prop:title | user | Input |
| 50 | prop:title | user | Output |
| 63 | toast | user | Voice settings saved |
| 65 | toast | user | Could not save voice settings |
| 122 | script | user | Send transcripts automatically |
| 122 | script | user | Skip review in conversation mode. |
| 125 | script | user | Keep conversation running in background |
| 126 | script | user | Keep the microphone active while this window is in the background. |
| 128 | script | user | Read replies automatically |
| 128 | script | user | Speak new replies in the focused session. |
| 133 | attr:title | user | Voice |
| 134 | attr:description | user | Choose where speech is processed. Cloud and remote engines receive your audio or reply text. |
| 140 | template-text | user | Engine |
| 167 | template-text | user | Default |
| 182 | template-text | user | API key |
| 186 | attr:placeholder | user | Saved in keychain on change |
| 188 | template-text | user | Clear key |
| 197 | template-text | user | Check configuration |
| 213 | template-expr | user | Delete |
| 213 | template-expr | user | Download |
| 217 | template-text | user | Microphone |
| 221 | template-text | user | System default |
| 223 | template-expr | user | Microphone |
| 228 | template-text | user | Hold to talk |
| 232 | template-text | user | Alt+Space |
| 233 | template-text | user | Control+Space |
| 239 | template-expr | user | Test recording |
| 241 | template-expr | user | Stop recording |
| 247 | template-text | user | Preview voice |
| 249 | template-text | user | Conversation |
| 258 | template-text | user | Discard |
| 259 | template-expr | user | Saving… |
| 259 | template-expr | user | Save |
