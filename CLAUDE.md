# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# AgentKeeper

Cross-platform Electron desktop app that drives the Claude Agent SDK from a
GUI, replacing the terminal `claude` workflow. End goal: Jira → worktree →
agent team → PR → merged, all from the app. Shipped so far (V0–V4, V2.1, most
of V5–V6): live sessions, worktrees, roles, agencies with `send_message`,
monitor grid, planner (plan files + MCP tools + views), skills + commands
managers, Jira board, GitHub PR views, project registry with focus model,
SQLite/Drizzle persistence, iOS companion + mobile server.

## Stack

- Electron + Vite + Vue 3 + TypeScript
- Tailwind + Shadcn-Vue
- pnpm workspaces
- `@anthropic-ai/claude-agent-sdk` (spawns a bundled `claude` subprocess)
- Pinia for renderer state
- keytar for API-key storage in the OS keychain

## Monorepo layout

```
apps/desktop/               Electron shell (main + preload + Vue renderer)
apps/desktop/src/main/      Node — agent driver, IPC, git worktrees, secrets
apps/desktop/src/preload/   contextBridge — exposes typed `window.agentkeeper`
apps/desktop/src/renderer/  Vue app (views, components, composables, stores)
apps/desktop/src/shared/    IPC contract types — pure, no runtime imports
apps/desktop/runtime/       @agentkeeper/runtime — agentkeeperd transport and CLI; nested so its
                            commits count toward desktop releases, whose version the server shares
packages/core/              shared harness abstraction (HarnessAdapter, session/event types)
packages/sdk/               @agentkeeper/sdk — plugin contract (types-only)
packages/cli/               CLI toolchain for plugin authors
plugins/github/             GitHub plugin (separately installed; V6)
plugins/jira/               Jira plugin (separately installed; V5)
packages/skills/            bundled agent skills (e.g. agent-role-generator)
apps/ios/                   SwiftUI companion app (pairs with the mobile server)
```

**Plugin wall:** plugins import ONLY from `@agentkeeper/sdk`, never from
core. That boundary is enforced by convention now, by the loader later.

## Vocabulary

- **WorkItem** — external unit of work (Jira issue, GitHub issue, manual)
- **Job** — one Role + one Worktree + one Session, optionally linked to a WorkItem
- **Role** — reusable agent config; markdown file with YAML frontmatter
- **Agency** — named bundle of Roles with a routing topology

Roles live at `.agentkeeper/roles/<id>.md` (project) or
`~/.agentkeeper/roles/<id>.md` (global). Agencies at
`.agentkeeper/agencies/<id>.md`. Project scope wins on id collision.

## Vertical slices

- V0 ✅ monorepo + Electron/Vue shell
- V1 ✅ read-only session viewer (reads `~/.claude/projects/**/*.jsonl`)
- V2 ✅ live sessions via Agent SDK — 🎯 dogfood point
- V2.1 ✅ SQLite/Drizzle persistence — all session, cost, stats, draft, project, and
  agency-handoff data written to a local DB; legacy JSON auto-imported on first launch;
  sessions UI redesigned with select mode + bulk delete
- V3 ✅ multi-session + worktrees + roles + agencies + monitor grid
- V4 ✅ skills + commands manager (wraps `npx skills`)
  - ✅ Skills: list, install, remove, preview — project + global scope
  - ✅ Commands: list, create, edit, delete — project + global scope
  - ✅ Full backend (skills.ts, commands.ts), IPC, preload
  - ✅ Routed views at `/skills` and `/commands`
- V5 ✅ Jira plugin (separately distributed; wraps user's `jira` CLI, Jira Cloud)
  - ✅ Plugin-owned board, issue detail, transitions, comments, ticket creation, settings,
    project mappings, session launch, and session history
- V6 ✅ GitHub plugin (separately distributed; PRs via `gh` CLI)
  - ✅ Plugin-owned PR list and detail views, Markdown, checks, reviews, comments,
    merge actions, project/repository filters, session launch, and session history
  - ⬜ Pull-request diff viewer (intentionally deferred)
  - ✅ Multi-repository discovery from the AgentKeeper project registry
  - ✅ Project registry — `recentProjectsStore` extended with `repo`
    (auto-detected from `.git/config`); adding a project auto-registers its
    GitHub repo. Context is now per-page (`usePageScope` + `ScopeBar`) and
    per-session (a session carries its own `projectPath`); the app-wide
    `focusedProjectPath` knob and `ProjectPicker` were removed. The legacy
    `projects.getFocused()`/`setFocused()` IPC still exists for the iOS
    companion and migration only — the renderer never reads it.
  - ✅ Sessions view — global list (all projects + General); per-session
    context badge and per-context filter pills
- Voice conversation — optional desktop and iOS dictation, read-aloud, and
  session voice controls. Engine contracts live in desktop `shared/voice.ts`.
  Desktop keys use the OS keychain. Review is the default and background
  capture requires opt-in. After building, run `node scripts/voice-e2e.cjs`
  from `apps/desktop` to exercise the loop with synthetic audio.
- Project actions — `.agentkeeper/project.json` (+ git-ignored
  `project.local.json`) declares setup/dev/check/cleanup and custom commands.
  They run on worktree create/remove, from the session header, from agents
  (`run_project_action` MCP tool), and before push review (`check`). Nothing
  runs until the user trusts the exact commands; any file change needs a new
  review. Config is always read from the registered checkout, never a
  worktree. See `docs/project-actions.md`; this repo's own config runs
  `pnpm typecheck && pnpm build` as `check`.
- Disposable environments — recipes in the `environments` section of
  `.agentkeeper/project.json` create, suspend, and destroy machines that the desktop
  opens as SSH runtimes (`main/environments/`). They share the project trust review. See
  `docs/runtime/environments.md`. After building, run
  `node scripts/runtime/package-server.mjs` from the repo root, then
  `node scripts/environments-e2e.cjs` from `apps/desktop` (needs Docker).
- Keep running — an opt-in setting leaves the local runtime running after quit
  (`main/runtime-process.ts`, `apps/desktop/runtime/src/desktop-lease.ts`). See
  `docs/runtime/keep-running.md`. After building, run
  `node scripts/keep-running-e2e.cjs` from `apps/desktop`.
  Blocking idle sleep during work is `main/runtime/keep-awake.ts`; test it on macOS with
  `node scripts/keep-awake-e2e.cjs`.
- Automatic workflow runs — schedules and provider events start reviewed workflow files
  (`main/workflows/automation.ts`, `shared/cron.ts`) in the runtime, with or without a
  window. Only the account owner's desktop turns them on: local, over SSH, or paired with
  the `owner` scope. Keep `workflows:configure` out of reach of every other device and of tokens. See `docs/workflows.md`. After building, run
  `node scripts/schedules-e2e.cjs` from `apps/desktop` (takes about two minutes).
- Remote access — the phone companion and an MCP endpoint for outside agents share
  `main/remote/`: `service.ts` holds the logic, `mobile-server.ts` and
  `remote/mcp-server.ts` are thin adapters, `listener.ts` owns binding, TLS, and
  Host/Origin checks, `tokens.ts` owns scoped tokens and the audit log. Add
  behavior to the service, not to an adapter. Both servers run in the runtime
  process. Paired devices use `remote/device-server.ts`: every method needs an entry
  in `remote/device-methods.ts`, and session access is capped by
  `main/access-ceiling.ts`. See `docs/remote-access.md` and
  `docs/security/runtime-access.md`. After building, run
  `node scripts/remote-e2e.cjs` and `node scripts/device-e2e.cjs` from
  `apps/desktop` to exercise it against the real app and a headless runtime.
  A link for another computer (`owner` scope) is served by the runtime server that SSH
  connections use; `node scripts/computer-link-e2e.cjs` covers it.
- Self-hosted relay — `agentkeeperd relay serve` (`main/relay/`) passes TLS through to runtimes that dial out
  to it (`main/remote/relay.ts`). It must never end visitors' TLS, and serves only `/device`: keep bearer tokens
  and MCP off it. See `docs/runtime/relay.md`. After building, run `node scripts/relay-e2e.cjs` from `apps/desktop`.
- Delegation map — Settings → Connections draws who can send work to whom. Graph, reach, and layout are pure
  functions in `renderer/src/lib/runtimeMap.ts`; `useRuntimeLinks` reads and changes saved links. After building,
  run `node scripts/runtime-map-e2e.cjs` from `apps/desktop` (four real runtimes, no SSH server needed).
- In-app browser — right-panel tabs (`main/browser-host.ts`), agent `browser_*` tools
  (`main/browser-tools.ts` over CDP), and link rules (`main/links.ts`). Pages are
  hostile: send broadcasts through `appWebContents()`, never `getAllWebContents()`.
  See `docs/browser.md` and `docs/security/browser.md`. After building, run
  `node scripts/browser-e2e/run.cjs` from `apps/desktop`.
  In a remote session `localhost` is the runtime's machine: `main/runtime-ports.ts` (one per
  server; a tab uses its session's) and
  `docs/runtime/remote-previews.md`.

## Commands

```
pnpm dev          # start electron-vite dev server
pnpm typecheck    # vue-tsc --noEmit across all workspaces
pnpm build        # full production build
```

All three commands run from the repo root and operate on the full monorepo.
Typecheck and build before every commit.

**Test in the background.** When you launch the app yourself, set
`AGENTKEEPER_BACKGROUND=1` (or run the `dev-background` project action) so it never
shows a window or takes focus from the user (`main/background-mode.ts`). It still
renders, so CDP, Playwright, and page screenshots work. New e2e scripts start with
`require('./background.cjs')`. Launch it visibly only when the user asks to see it.

## IPC data-flow pattern

Every new feature that spans main ↔ renderer follows this four-file path:

1. **`apps/desktop/src/shared/ipc-contract.ts`** — add the method signature to the `AgentKeeperAPI` type and the channel constant to `IPC_CHANNELS`.
2. **Main.** Anything that touches SQLite, harnesses, or session state runs in
   the runtime process (`agentkeeperd`): add the handler to
   `apps/desktop/src/main/runtime/handlers.ts` and the key to
   `RUNTIME_CHANNEL_KEYS` in `shared/runtime-protocol.ts`, and `ipc.ts`
   forwards it. Window, dialog, browser, voice, and plugin-host work stays a
   desktop `ipcMain.handle` in `apps/desktop/src/main/ipc.ts`. The desktop
   process never opens the database. See `docs/plans/headless-runtime.md`.
3. **`apps/desktop/src/preload/index.ts`** — expose it through `contextBridge.exposeInMainWorld` so the renderer sees `window.agentkeeper.<namespace>.<method>`.
4. **Renderer** — call `window.agentkeeper.<namespace>.<method>()` from a composable or Vue component.

Never import from `main/` or `preload/` in the renderer, and never import from `renderer/` in main. The shared types package (`src/shared/`) is the only cross-boundary import.

## Vue Query conventions

All async renderer data goes through `@tanstack/vue-query`. The canonical key registry is `apps/desktop/src/renderer/src/lib/queryKeys.ts` — add new key families there. Composables in `src/renderer/src/composables/` wrap `useQuery`/`useMutation` and are the right layer for data-fetching logic; views should consume composables rather than call `window.agentkeeper` directly.

## Router

`apps/desktop/src/renderer/src/router/index.ts` uses `createWebHashHistory` for
host-owned routes. Plugin pages are declared in the plugin manifest and rendered by
the generic `/plugins/:pluginId/:pathMatch(.*)*` host route; do not add provider-specific
routes to the desktop router.

## Keyboard shortcuts

Register desktop commands in `apps/desktop/src/shared/shortcuts.ts`. Use the
shared matcher for input and the current binding for hints. See
[docs/shortcuts.md](docs/shortcuts.md) for contexts, layouts and tests.

## Plugin settings architecture

Plugin settings pages are renderer views declared by `contributes.settings` and
`contributes.routes` in the plugin manifest. The generic plugin host renders them in
the same sandboxed iframe used for other plugin views. Provider-specific Vue panels
must not be compiled into the desktop application. See `docs/plugins.md` for the full
authoring and distribution contract.

## Commit format

```
<type>: <short imperative subject>

<body: what changed and why. Call out deferred work or known gaps.>

Co-Authored-By: <the authoring model> <noreply@anthropic.com>
```

Use a conventional Git-flow prefix for `<type>`, such as `feat`, `fix`, or `chore`.
Use the same type prefix with a slash for branch names, for example
`feat/session-sidebar-project-tree`.

Every commit gets a `Co-Authored-By` trailer naming the model that wrote it
(e.g. `Claude Fable 5 <noreply@anthropic.com>`).

## Agency workflow

Each slice or task = one agency run in a dedicated worktree
(`<project>--worktrees/<branch>/`). The `delivery-team` agency (planner,
developer, reviewer) is the default — user tasks enter the planner, which
delegates to the developer, consulting the reviewer on substantial work.
Fresh worktree per task keeps runs isolated.

Inter-agent messaging via `mcp__agentkeeper__send_message(to, content)`.
The orchestrator blocks the caller until the target idles; the target's
plain-text reply is returned as the caller's tool_result. Rules and limits:

- Calling `send_message` back at the peer that addressed you is a cycle and
  will be rejected — reply with plain text, which is auto-captured.
- Direct instance-id sends (`to: "developer-2"`) to an instance mid-message
  are rejected with a retry error; address the role to reach any idle
  instance.
- Waits are bounded: if the target doesn't idle within 15 minutes
  (`AGENTKEEPER_SEND_MESSAGE_TIMEOUT_MS` override), the caller gets an error
  string instead of hanging. Queued role-targeted messages time out the same
  way with a NOT-delivered error.
- Agency agents cannot spawn subagents — the `Agent` tool is removed from
  their context (`disallowedTools`). Delegation goes through `send_message`.
  Solo sessions keep subagents, including background ones: the session parks
  after its turn and auto-resumes when the background task completes.

## Gotchas

- **Auth**: Pro/Max plan (existing `claude login`) OR Anthropic Console key
  (keytar). Don't hardcode or read env for ANTHROPIC_API_KEY; go through
  the secrets store in `main/secrets.ts`.
- **IPC structured-clone**: never pass Vue Proxy objects, class instances,
  AbortControllers, or functions across IPC. `toRaw()` + spread, or JSON
  round-trip, before `ipcRenderer.invoke` or `webContents.send`.
- **Permission mode**: full access (`'bypassPermissions'`) stays the default.
  Modes that ask route through the approval broker (`main/approval-broker.ts`).
  Claude reaches it via `permissionPromptToolName` → an in-process MCP tool;
  ACP and OpenCode reach it through their permission requests. Still never
  introduce a `canUseTool` callback; functions in SDK options can't cross its
  internal serialization boundary. Command policy rules
  (`.agentkeeper/policy.json`) and per-harness guarantees: `docs/approvals.md`.
- **`allowedTools` restricts nothing**: it is only a permission-prompt bypass
  list, inert under `bypassPermissions`. A real restriction is
  `disallowedTools`, which removes the tool from the model's context — that
  is how agencies deny `Agent`. Roles do not carry tool lists; behavioral
  constraints belong in the role's system prompt.
- **zod**: pinned to ^4 for SDK compatibility.

## What NOT to do

- Don't push or force-push without explicit instruction.
- Don't reach into `packages/core` from a plugin. Only `@agentkeeper/sdk`.
- Don't write comments that describe WHAT code does — only non-obvious
  WHY. No file-level docstrings.
- Don't add backwards-compat shims for code that isn't shipped yet.

## iOS Companion

Turn on phone access in Settings → Sharing & access in the desktop app and create a pairing code.
Open `apps/ios/AgentKeeperRemote/AgentKeeperRemote.xcodeproj` in Xcode, set your
development team, build and run on device or simulator. Scan the code in the iOS app's Setup
screen, open the link, or paste it. The app keeps one key per computer (`App/RuntimeStore.swift`,
`Network/Device*.swift`); access tokens still work. The `AgentKeeperRemote` scheme runs the unit
tests. After building the desktop, run `node scripts/ios-e2e.cjs` from `apps/desktop` to drive the
simulator against real headless runtimes. For TestFlight: archive → Distribute App → App Store
Connect → upload. Bundle ID: `com.agentkeeper.remote`.
