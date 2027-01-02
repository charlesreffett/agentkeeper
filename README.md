# AgentKeeper

AgentKeeper is a cross-platform desktop app for running coding agents, managing
Git worktrees, and coordinating agent teams from one workspace. It supports
Claude Code, OpenCode, Codex, Cursor, and Grok through a shared harness interface.
Available models and features depend on the selected harness.

- Run live sessions with streaming output, tool activity, and session history.
- Switch harnesses from the model picker between turns, or choose **Switch
  harness** when a plan limit interrupts work. Review the destination,
  permissions and outgoing context before confirming. A paused turn resumes
  immediately, ahead of queued messages. Otherwise the new thread waits for
  your next message. The paired iOS app can review and confirm a switch too.
- Open **Session context** on desktop to edit the suggested summary, pin
  decisions, select images and review the outgoing history. Suggestions come
  from local visible message excerpts. Saved edits remain until you replace
  them. The history sent to another provider excludes private reasoning,
  raw tool results and side conversations.
- Each handoff keeps the same workspace. It sends up to 3,000 characters of
  the original request, up to 24,000 characters of recent chat and up to
  6,500 characters of notes in the first input. Limits may be lower for
  small context windows. Native logs stay with their original harnesses.
  Unavailable segments are flagged. Editing and regenerating past messages
  are disabled once native threads are linked.
- Claude Code and Codex can receive selected original images when the model
  supports them. For other adapters, add descriptions on desktop. Images
  attached to interrupted input travel with the retry on image-capable
  adapters. Project chats can opt into MCP history search and selected image
  retrieval on supported harnesses. Local context, image copies and pending
  retries are stored in the app database and removed with the session.
- For an agency, select a role and switch when the team is idle. Claude Code
  and OpenCode support team coordination. Other targets pause peers and
  route input to the selected role working solo. Switch that role to a team
  harness to restore coordination. Role definitions stay unchanged.
- After a restart, review any unconfirmed delivery before retrying. A
  provider may have performed work even if it never reported completion.
- Organize projects and worktrees, configure reusable roles, and coordinate
  agencies with message routing and a monitor grid.
- Manage plans, skills, slash commands, and external MCP servers.
- Install the GitHub and Jira plugins for pull-request and issue workflows.
- Connect an iOS companion app to the desktop over the local network.

Session and application data are persisted locally with SQLite and Drizzle.

## Reviewing external skills

In **Skills**, enter a public GitHub `owner/repo` or an HTTPS GitHub tree URL.
Use a tree URL to narrow the review to one folder or pin a commit. AgentKeeper
inspects remote packages in a temporary Git checkout with hooks disabled.
Standalone review downloads text into memory. Neither path runs the skills
CLI, package scripts, or an agent. Review each file and approve only skills you trust. A review expires
after 15 minutes. Installation uses the reviewed copy and refuses to overwrite
an existing skill. Remote machines need a runtime that supports skill review.

Standalone reviews accept up to 300 files, 512 KiB per file and 4 MiB total. Binary files,
links, hidden files and nested skills are unsupported. If the repository
contains unrelated files that prevent review, use a more specific tree URL.
The installer blocks recognized instruction overrides and inline skill hooks.
Native packages can include executable files and optional harness hooks.
Review those separately before enabling them.
Warnings can miss malicious instructions. Once installed, a skill can influence
agents with the permissions of their harness. AgentKeeper asks for one-time
approval for recognized script and installer commands sent to its approval
broker. Commands run outside that broker and previously installed skills
are outside the installation review.

## Continue a conversation in the terminal or chat

In an idle solo Claude Code or Codex session, open **Session actions → Resume in
terminal**. The desktop starts the configured native CLI with the existing
session ID in the same checkout. Agents with roles, agencies, child sessions,
running work and pending approvals cannot hand off. The CLI uses its own
configuration and permissions. Finish any in-progress work before switching.

While the CLI is running, chat input is paused. **Show terminal** returns to
the terminal tab. Exit the CLI normally or choose **Resume in AgentKeeper chat**
to stop it and reload the native transcript. Stopping the CLI interrupts any
work in progress. Chat uses the same conversation on your next message.

For a CLI conversation started elsewhere, exit that CLI first. In a new chat
for the same project, choose **Session actions → Resume in AgentKeeper chat**,
select Claude Code or Codex and enter the native session UUID. The conversation
must be available in the configured local history. If AgentKeeper already tracks
it, open the existing session. AgentKeeper can prevent concurrent input from
its own managed terminals and chat, but cannot detect independent CLI processes.

**Fork conversation** creates a separate unsent draft using the original visible
request and up to 24,000 characters of recent chat. Review its project and
worktree before sending. It does not copy files, tool state or native identifiers.
**Export conversation** saves visible user and assistant text from the selected
conversation as Markdown. Both omit tool calls, private reasoning, side threads
and attachments. **Switch harness** and **Session context** use the existing
cross-provider handoff flow.

## Stack

- Electron + Vite + Vue 3 + TypeScript
- Tailwind + Shadcn-Vue
- pnpm workspaces
- Claude Agent SDK, OpenCode SDK, CLI adapters, and ACP adapters for agent execution
- Pinia for renderer state and TanStack Vue Query for server state
- SQLite + Drizzle for local persistence
- keytar for API-key storage in the OS keychain

## Prerequisites

- Node.js >= 24
- pnpm 11.20.0, pinned in `package.json`
- Git for project and worktree workflows
- The executable and authentication required by your chosen agent harness

Claude Code supports an existing authenticated account or an Anthropic Console
API key stored in the OS keychain. Other harnesses use their own authentication
flows. Configure authentication and executable overrides in **Settings → Models &
Harnesses**.

## Getting started

```bash
corepack enable   # enable package-manager shims
pnpm install      # install all workspace dependencies
pnpm dev          # start the Electron app in dev mode
```

After launch, add a local project and choose a harness and model for a new
session. Check **Settings → Models & Harnesses** if a harness is unavailable or
needs authentication.

GitHub and Jira integrations are separately installed `.akp` plugins; a clean
desktop installation includes the plugin host without these integrations. See
the [plugin guide](./docs/plugins.md) for installation and local development.

## Common commands

```bash
pnpm dev          # run the desktop app (electron-vite dev server)
pnpm typecheck    # type-check all workspace packages
pnpm build        # build packages, plugins, and the desktop app
pnpm --filter desktop test # run desktop tests
pnpm --filter desktop test:layout # run Electron layout regressions after building
pnpm pack:plugins # build installable GitHub and Jira .akp packages
pnpm dist:mac     # build a macOS distributable
pnpm dist:win     # build a Windows distributable
```

The layout suite uses a disposable profile and repository. It exercises native
tab drags, divider resizing, drop previews, sidebar allocation, focus controls,
minimum sizes, and resize-handle feedback. To use an already running development
renderer, pass `--renderer-url=http://localhost:5174` (use the URL from `pnpm dev`).
Set `ELECTRON_PATH` if Electron is installed outside the desktop package. Failed
runs retain a screenshot and fixtures in the temporary directory printed by the suite.

Plugin validation commands:

```bash
pnpm verify:plugin-boundaries # check plugin imports and host boundaries
pnpm verify:plugin-packages   # build and validate plugin artifacts
pnpm verify:sdk-package       # build and validate the public SDK package
```

Run `pnpm typecheck` and `pnpm build` before every commit. For signed production
releases, previews, and updater configuration, see the
[release guide](./docs/releasing.md).

## Monorepo layout

```
apps/desktop/               Electron shell (main + preload + Vue renderer)
apps/desktop/src/main/      Node — agent driver, IPC, git worktrees, secrets
apps/desktop/src/preload/   contextBridge — exposes typed `window.agentkeeper`
apps/desktop/src/renderer/  Vue app (views, components, composables, stores)
apps/desktop/src/shared/    IPC contract types — pure, no runtime imports
apps/ios/                   iOS companion app (SwiftUI)
packages/core/              Shared harness abstraction and session/event types
packages/sdk/               @agentkeeper/sdk — plugin contracts and runtime/test helpers
packages/cli/               akp CLI for plugin development and packaging
packages/skills/            Bundled agent skills
plugins/github/             GitHub plugin (separately installed)
plugins/jira/               Jira plugin (separately installed)
```

## Vocabulary

- **WorkItem** — external unit of work (Jira issue, GitHub issue, manual)
- **Job** — one Role + one Worktree + one Session, optionally linked to a WorkItem
- **Role** — reusable agent config; markdown file with YAML frontmatter
- **Agency** — named bundle of Roles with a routing topology

Roles live at `.agentkeeper/roles/<id>.md` (project) or `~/.agentkeeper/roles/<id>.md`
(global). Agencies at `.agentkeeper/agencies/<id>.md`. Project scope wins on id collision.

## Contributing

See [CLAUDE.md](./CLAUDE.md) for architecture details, the IPC data-flow pattern,
Vue Query conventions, and the commit format. See the [plugin author and release
guide](./docs/plugins.md) for the plugin boundary, package format, renderer bridge,
and distribution workflow. Key rules:

- Plugins import only from `@agentkeeper/sdk`, never from `packages/core`.
- Cross-boundary code goes through `apps/desktop/src/shared/` only.
- Don't push or force-push without explicit instruction.

### Commit format

```
<type>(<scope>): <short imperative subject>

<body: what changed and why. Call out deferred work or known gaps.>
```

## iOS Companion

Turn on phone access in **Settings → Connections → Sharing & access** in the desktop app, then
create a pairing code. Open `apps/ios/AgentKeeperRemote/AgentKeeperRemote.xcodeproj` in
Xcode, set your development team, then build and run on a device or simulator. Scan
the code on the iOS Setup screen, or enter the address, token, and certificate
fingerprint by hand. Bundle ID: `com.agentkeeper.remote`.

## Connecting other agents

AgentKeeper can serve its sessions, plans, and usage to Claude Code, Codex, and
other MCP clients. Turn on the MCP endpoint in **Settings → Connections → Sharing & access** and
create a token; the page shows the setup command for each client. See
[Remote access](docs/remote-access.md) for scopes, encryption, and limits.

Running from the primary checkout uses the normal AgentKeeper data directory, so `pnpm dev` there shows your real projects and sessions. Linked git worktrees get their own data directory (`AgentKeeper-dev/<hash>`) so smoke-test copies can run alongside the main app and each other. Set `AGENTKEEPER_USER_DATA_DIR` to override the development profile. For agent smoke tests, use the `dev-background` project action: it keeps the app running after the agent replies and never shows a window or takes focus. Any development launch does the same with `AGENTKEEPER_BACKGROUND=1`; inspect it over the debug port. The e2e scripts set it by default, so run them with `AGENTKEEPER_BACKGROUND=0` to watch.
