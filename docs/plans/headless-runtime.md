# Headless runtime (`agentkeeperd`)

Status: Phase 0 implemented. Phases 1–6 are design only.

## Goal

Split AgentKeeper into one headless **runtime** per machine and any number of
**clients**.

- The runtime (`agentkeeperd`) is the only owner of SQLite, harnesses,
  sessions, approvals, worktrees, terminals, project actions, workflows, and
  the event bus.
- Clients are the desktop app, the iOS companion, desktop apps on other
  computers, and MCP agents. The desktop is a client that can also start and
  manage the local runtime.
- Every client connects **directly** to each runtime it uses. Clients never
  relay for other clients. A phone talks to a desktop machine only when it
  connects to that machine's runtime.

## Transports

| Transport | Use |
| --- | --- |
| Unix socket / named pipe | Local desktop ↔ local runtime |
| SSH stdio (`ssh host agentkeeperd --stdio`) | Remote dev boxes (default for remote) |
| WSS via `main/remote/listener.ts` | Phone and always-on access |

Remote runtimes are never reached over plain HTTP.

## Protocol

- JSON-RPC 2.0. The request surface is the `AgentKeeperAPI` type in
  `apps/desktop/src/shared/ipc-contract.ts`; no second contract.
- `subscribe({ topics, since: seq })` streams runtime events. Each event has a
  seq number and is persisted, so a reconnecting client replays everything
  after its last seq. When the gap is too old to replay, the runtime sends a
  snapshot instead. Replay or snapshot restores streaming transcripts and
  pending approvals after a reconnect.

## Security

- Runtime identity is a pinned certificate fingerprint.
- Device pairing: one-time code, then a device keypair and a signed challenge
  on every connect.
- Scopes: `read`, `control`, `debug` (exist today for remote access), plus a
  new `admin` scope for pairing, token management, and runtime settings.
- Secrets backend order: keytar → libsecret → encrypted file. Never plaintext.
- Harness credentials (API keys, CLI logins) are never readable by clients.

## Decisions

### Plugin backend placement (designed, not implemented)

Each plugin manifest declares where its backend runs: `client`, `runtime`, or
both.

- Client-only example: an email-reader plugin. It needs the user's mail
  account, not a repository.
- Runtime examples: the GitHub and Jira backends, which need the repository
  and the `gh` / `jira` CLIs on the machine that holds the checkout.
- Plugin UI iframes always run on the client.

### Direct connections only

No client relays another client's connection. Each connection has its own
pairing, token, and scope.

### Background agents

"Keep agents running when AgentKeeper is closed" defaults to **off**. The
first time a user enables a scheduled workflow, the app offers to turn it on.

### Local runtime binary

The local runtime runs as the Electron binary with `ELECTRON_RUN_AS_NODE=1`,
so native modules (better-sqlite3, keytar, node-pty) keep the Electron ABI
and the app ships one set of native builds.

## Open question: user identity on shared runtimes

**Must be resolved before any phase that runs `git` or `gh` on a shared
runtime.**

Two people using one remote runtime must never have commits, pushes, PR
comments, or harness usage attributed to the wrong person or to a shared
account. Harness accounts and billing have the same attribution problem as
`gh`.

Lead's proposal:

1. **A runtime has exactly one owner principal.** Shared hardware runs one
   runtime per OS user: `ssh alice@box agentkeeperd --stdio` starts Alice's
   runtime under her uid, with her git config, `gh` auth, `claude`/`codex`
   login, and file permissions. This gives correct attribution and OS-level
   isolation. Isolation matters because agents in `bypassPermissions` mode
   could otherwise read each other's worktrees and credentials.
2. **Collaboration across people** uses explicit cross-runtime sharing grants,
   added later.
3. **A true multi-principal runtime is deferred.** It would need a per-user
   uid for harness processes and per-session identity: `GIT_AUTHOR_*` /
   `GIT_COMMITTER_*`, a per-user `GIT_CONFIG_GLOBAL`, a credential helper
   `git-credential-agentkeeper` that forwards to the owning user's client (like
   ssh-agent forwarding), per-user `CLAUDE_CONFIG_DIR` / `CODEX_HOME`, and
   commit signing with forwarded keys.

## Phases

0. **Seams, same process** (done, see below). No user-visible change.
1. **Process split.** Runtime in its own process over a local socket. Desktop
   main becomes the router between renderer IPC and runtime RPC. Persisted
   event log and replay.
2. **Remote servers move into the runtime.** Phone and MCP servers run inside
   the runtime. Device pairing. `admin` scope.
3. **Headless distribution.** Node-ABI native builds of better-sqlite3,
   keytar, and node-pty. `agentkeeperd pair`. launchd and systemd units.
   Secrets fallback chain. SSH stdio transport.
4. **Multiple runtimes in one desktop.** Ids qualified as `(runtimeId, id)`.
   `runtimeId` is the first segment of every Vue Query key. Merged lists with a
   machine badge. Projects are per runtime and linked across runtimes by git
   remote.
5. **Remote dev ergonomics.** Port-forwarded previews, remote project actions,
   remote browser tools.
6. **Disposable cloud runtimes.**

## Phase 0: what landed

All under `apps/desktop/src/main/`.

### Event bus — `runtime/events.ts`

- Typed topics (`RuntimeTopics`), `emit(topic, payload)`, `subscribe()`,
  `currentSeq()`. Every event gets `{ seq, at, topic, payload }`. `seq`
  increases strictly per process, so Phase 1 can persist events and replay
  by seq without changing emitters.
- `runtime-event-forwarding.ts` is the only Electron adapter. It maps each
  topic to the existing IPC channel and sends through `appWebContents()`,
  never `getAllWebContents()`. It also shows the native notification for
  `cleanup.attention`. Started once in `index.ts`.

Send sites moved to `emit`:

| Module | Topics |
| --- | --- |
| `agent.ts` | `session.created`, `session.deleted`, `session.event`, `session.status`, `session.stats`, `session.queue`, `agency.scaling` |
| `approvals.ts` | `approvals.changed` |
| `terminal.ts` | `terminal.data` |
| `models.ts` | `models.changed` |
| `project-actions.ts` | `projectActions.run`, `projectActions.notice`, `projectActions.output` |
| `task-cleanup.ts` | `cleanup.offer`, `cleanup.attention`, `cleanup.progress` |
| `harness-updates.ts` | `harnessUpdates.state` |
| `usage/limits.ts`, `usage/scanner.ts` | `usage.limits`, `usage.scan` |
| `plans.ts`, `plan-orchestration.ts` | `plans.updated`, `plans.progress` |
| `ipc.ts` (harness command watcher) | `commands.changed` |

`orchestrator.ts` had only an unused `BrowserWindow` import, which is gone.
Mobile pushes (`pushToMobile`, `notifyMobileSessionsChanged`) still go
straight to `mobile-push.ts`. They move behind the bus in Phase 2, when the
phone server moves into the runtime.

Send sites that stay Electron-coupled because they are client-side:

- `browser.ts`, `browser-host.ts`, `links.ts`: the in-app browser.
- `ui-scale.ts`, `window-appearance.ts`, `app-menu.ts`, `app-updater.ts`,
  `index.ts` (open-file, links), and `ipc.ts` (notification navigate):
  windows, menus, and app updates.
- `i18n.ts`: sets the Chromium locale and pushes `i18nChanged`. Runtime
  strings use `translate.ts`. Phase 1 splits locale state from the Chromium
  switch.
- `watcher.ts`: per-`webContents` refcounted subscriptions. In Phase 1 these
  become per-connection subscriptions.
- `plugin-host.ts`, `plugin-sandbox.ts`, `plugin-loader.ts` (`before-quit`),
  and `wirePluginEventRelay` in `ipc.ts`: plugin hosting waits on the
  backend-placement design.
- `remote/debug-tools.ts`: screenshots and window state, debug only.

### Runtime environment — `runtime/environment.ts`

`runtimePaths()` (`userData`, `temp`) and `runtimeInfo()` (`version`,
`packaged`) replace `app.getPath` / `app.getVersion` / `app.isPackaged` in
`settings.ts`, `reset.ts`, `mobile-server.ts`, `remote/mcp-server.ts`,
`remote/tls-identity.ts`, `voice/stt/local.ts`, `plugin-manager.ts`,
`plugin-loader.ts`, `plugin-l10n.ts`, and `ipc.ts`.
`electron-runtime-environment.ts` is imported first by `index.ts`. It applies
the development data directory and then configures the environment, so no
module can read paths before they are set.

### Client ports

- `runtime/browser-port.ts`: `agent.ts` (closing session tabs) and
  `orchestrator.ts` (agent `browser_*` tools) call this port instead of
  importing `browser.ts`. `index.ts` installs the Electron implementation. A
  runtime with no browser has no tabs to close and offers no browser tools.
- `runtime/workers.ts`: `usage/scanner.ts` forks its worker through
  `forkWorker()`. Electron installs `utilityProcess.fork`. A standalone
  runtime needs a `child_process.fork` launcher, and `scan-worker.ts` must
  stop using `process.parentPort` (Phase 1).

### Secrets — `secrets.ts`

`SecretsBackend` (`get`, `set`, `delete`, `accounts`) with keytar as the only
implementation. Still calling keytar directly: `plugin-host.ts` and
`plugin-manager.ts`, which use per-plugin keychain services. They move to the
backend with the plugin work.

### Terminals

`terminal.ts` no longer registers `ipcMain` handlers. It exports
`createTerminal`, `attachTerminal`, `writeTerminal`, `resizeTerminal`, and
`killTerminal`. `ipc.ts` registers the handlers.

### RuntimeApi seam — `runtime/session-api.ts`

These `ipc.ts` handlers now delegate to Electron-free functions, which are the
future RPC handlers: session start (MCP server selection and title
generation), input, steer, queued steer and send-now, interrupt, terminate,
`approvals.list`, and `approvals.decide`. The Electron-specific error
flattening stays in `ipc.ts` (`withPlainError`).

Still inline in `ipc.ts`, to do in Phase 1: historical sessions, session
context, model and permission changes, reopen and transfer, agencies, roles,
skills, commands, plans, worktrees, git, diffs, review notes, project actions,
task cleanup, usage, workflows, settings, plugins, and harness auth.
`remote/service.ts` keeps its own input and start paths. It should call
`session-api.ts` once the shapes line up.

### Guard — `runtime/electron-boundary.test.ts`

Fails if any listed runtime module, or anything it imports at runtime,
imports `electron` or `app-web-contents`. Covered transitively: `agent.ts`,
`approval-broker.ts`, `approvals.ts`, `harness-updates.ts`, `models.ts`,
`orchestrator.ts`, `plan-orchestration.ts`, `plans.ts`, `project-actions.ts`,
`remote/service.ts`, `remote/tls-identity.ts`, `reset.ts`, `secrets.ts`,
`session-registry.ts`, `sessions.ts`, `settings.ts`, `task-cleanup.ts`,
`terminal.ts`, `usage/limits.ts`, `usage/scanner.ts`, `voice/stt/local.ts`,
`workflows/runtime.ts`,
`worktrees.ts`, `runtime/*`.

Covered for direct imports only, because a dependency is still coupled:

| Module | Reaches Electron through |
| --- | --- |
| `mobile-server.ts` | `voice/index.ts` (`Menu`) |
| `remote/mcp-server.ts` | `remote/debug-tools.ts` |
| `plugin-manager.ts` | `plugin-loader.ts` |
| `plugin-l10n.ts` | `i18n.ts` |
