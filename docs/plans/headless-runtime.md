# Headless runtime (`agentkeeperd`)

Status: Phases 0 and 1 implemented, plus the server runtime (most of Phase 3:
packaging, SSH stdio, services, secrets fallback), Phase 2, Phase 4, remote
previews (Phase 5), and disposable environments (Phase 6).
Operator guides: `docs/runtime/running-a-server.md` and
`docs/runtime/smoke-testing.md`.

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

## Layout

```
apps/desktop/          Electron client (+ spawns local runtime)
apps/desktop/runtime/  agentkeeperd — headless runtime
apps/ios/              iOS client
packages/core, sdk, cli unchanged
```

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

### Plugin backend placement

Each plugin manifest declares where its backend runs: `client`, `runtime`, or
both.

- Client-only example: an email-reader plugin. It needs the user's mail
  account, not a repository.
- Runtime examples: the GitHub and Jira backends, which need the repository
  and the `gh` / `jira` CLIs on the machine that holds the checkout.
- Plugin UI iframes always run on the client.

Implemented; see [Plugin backend placement: what landed](#plugin-backend-placement-what-landed).

### Direct connections only

No client relays another client's connection. Each connection has its own
pairing, token, and scope.

### Background agents

"Keep agents running when AgentKeeper is closed" defaults to **off**.
Implemented; see `docs/runtime/keep-running.md`.

The first schedule a user turns on for a project on this computer brings an
offer to turn it on, once. See "Automatic workflow runs" below.

### Local runtime binary

The local runtime runs as the Electron binary with `ELECTRON_RUN_AS_NODE=1`,
so native modules (better-sqlite3, keytar, node-pty) keep the Electron ABI
and the app ships one set of native builds.

## User identity on shared runtimes (decided)

Decided and built: **one runtime per OS account**, as in point 1 below. There
is no shared runtime and no registry of runtimes on a server. Points 2 and 3
remain future work. The original discussion follows.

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
2. **Remote servers move into the runtime** (done, see below). Phone
   and MCP servers run inside the runtime. Device pairing. `admin` scope.
3. **Headless distribution.** Node-ABI native builds of better-sqlite3,
   keytar, and node-pty. `agentkeeperd pair`. launchd and systemd units.
   Secrets fallback chain. SSH stdio transport.
4. **Multiple runtimes in one desktop** (done, see below). Ids qualified as `(runtimeId, id)`.
   `runtimeId` is the first segment of every Vue Query key. Merged lists with a
   machine badge. Projects are per runtime and linked across runtimes by git
   remote.
5. **Remote dev ergonomics.** Port-forwarded previews, remote project actions,
   remote browser tools.
6. **Disposable environments** (done, see below).

## Phase 6: disposable environments, what landed

Operator and recipe guide: `docs/runtime/environments.md`. Bring your own
infrastructure: a project declares recipes, the runtime runs them, and the
desktop connects to the result over SSH, beside its other machines.

- **Where it runs.** `main/environments/` runs in the runtime that holds the
  project checkout, because trust and project config live there. The desktop
  contributes its own login key at creation and keeps its own host key pin
  (`environments/connect.ts`), so it connects directly.
- **Contracts.** Types and zod schemas are in `shared/environments.ts`. IPC is
  `window.agentkeeper.environments.*` and the event topic
  `environments.changed`. Environment ids carry the `RuntimeId` of the runtime
  that manages them, so every call goes there. `SshConnectionInput` gained
  `environment: { id, identity, managedBy }`, which makes `sshArgs()` use the
  pinned `known_hosts` only. Dropping that field would lose the pin, so
  `normalizeSshConnection` drops the whole connection when it is damaged.
- **Connections.** `RuntimeConnections.connectEnvironment()` adds a saved
  connection, or turns the existing one on at the address the environment has
  now. An environment is the same one by id and manager, never by address, and
  its `RuntimeId` is derived from those too, so browser profiles, tabs, and
  drafts follow the environment and not whichever machine has its address.
  `syncEnvironments()` turns the connection off when a suspend or destroy
  starts, turns it on again when that failed and the machine is still up, and
  removes it once the environment is destroyed, both on `environments.changed`
  and when the managing runtime connects. `SavedRuntimeConnection.paused` says
  that AgentKeeper turned it off, not the user: `stopping` or `suspended`. Only
  `connectEnvironment()`, which a person starts, resumes a suspended one. At
  startup an environment is dialed after its manager was asked about it, or
  when the manager cannot be reached.
- **Idle suspend.** `environments/last-use.ts` runs in every runtime and records
  the last use: events of agents, terminals, and project actions, forwarded data
  (`onForwardedTraffic` of `RuntimeServer`), and the channels in
  `PERSON_CHANNEL_KEYS`. Add a channel there when only a person can cause the
  call. Reading makes no such call, so the session view reports it with
  `runtime.reportUse()`. `internal:environmentService.activity` answers with
  `idleForMs`, and the manager compares it with the recipe's setting.
- **Trust.** Recipes are part of the project trust hash. Configs without
  environments keep their old hash.
- **State.** `<data>/environments/state.json`, atomic, with a revision. No
  migration.

Gaps:

- The server package is not shipped with the app or downloaded.
- An agent that starts in the moment between the idle check and the recipe's
  suspend command is suspended with the machine.
- Reading a session on a phone does not count as use. Neither does work in the
  user's own SSH login.
- Providers other than local Docker are untested sketches. Windows is untested.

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
Mobile pushes (`pushToMobile`, `notifyMobileSessionsChanged`) still went
straight to `mobile-push.ts` in this phase. Phase 2 moved them behind the bus
along with the phone server.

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
`plugin-loader.ts` (since removed), `plugin-l10n.ts`, and `ipc.ts`.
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
implementation at the time. Plugin secrets joined it with the plugin placement
work.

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

## Phase 1: what landed

The runtime runs as its own process. The desktop starts it, talks to it
over a private local socket, and routes renderer IPC to it. The preload and
renderer contract did not change, apart from one new push channel
(`runtime:status`).

### Where the code lives

- **`apps/desktop/runtime` (`@agentkeeper/runtime`)** holds the transport, with no
  AgentKeeper domain code: NDJSON framing (`framing.ts`), a bidirectional
  JSON-RPC 2.0 peer (`peer.ts`), the replay ring buffer (`event-log.ts`), the
  data-folder lock (`lock.ts`), socket and token-file helpers (`socket.ts`),
  and `RuntimeServer` / `RuntimeClient`. It has no Electron import or
  dependency; `src/electron-boundary.test.ts` enforces that.
- **Typed channel lists** live in `apps/desktop/src/shared/runtime-protocol.ts`,
  not in a `packages/runtime-protocol`. They are derived from
  `IPC_CHANNELS` / `AgentKeeperApi` in `shared/ipc-contract.ts`, so the
  contract stays one type definition. A separate package would have to
  import the desktop's shared folder or duplicate it.
- **Domain modules stay physically in `apps/desktop/src/main`.** The daemon
  entry is `main/runtime/daemon.ts`, bundled by electron-vite as
  `out/main/agentkeeperd.js`. That way better-sqlite3, keytar, and node-pty
  resolve from the desktop's `node_modules` with the Electron ABI. Moving
  those files into `apps/desktop/runtime` waits for Phase 3's Node-ABI builds (see
  Deferred).

### Process and transport

- **Spawn.** `main/runtime-process.ts` (`RuntimeSupervisor`) runs
  `process.execPath out/main/agentkeeperd.js` with `ELECTRON_RUN_AS_NODE=1`.
  Paths and version are passed as `AGENTKEEPER_RUNTIME_*` variables
  (`runtime/daemon-env.ts`). The daemon prints `agentkeeperd:ready` or
  `agentkeeperd:fatal {json}` on stdout. A fatal database error carries the
  same title and detail that the old in-process startup dialog showed.
- **Socket.** The default path is `<userData>/runtime/agentkeeperd.sock`. It
  is created under umask `0177` and then chmodded to `0600`, inside a
  directory that is `0700` and checked to be owned by the current uid. When
  that path is longer than 100 bytes (`sun_path` is 104 bytes on macOS and
  108 on Linux), the socket moves to
  `$TMPDIR/agentkeeper-<uid>/<sha256(dataDir)[:16]>.sock`, also in a `0700`
  directory. On Windows it is `\\.\pipe\agentkeeperd-<hash>`. There is no TCP
  listener.
- **Peer check.** Node exposes no `SO_PEERCRED` / `getpeereid`. The
  same-user guarantee therefore comes from the `0700` directory and the
  `0600` socket. On top of that, every connection must present the token
  from `agentkeeperd.token` (`0600`, regenerated on each start) in
  `runtime.hello`. The token is compared in constant time.
- **Lock.** `agentkeeperd.lock` is created with `wx` and `0600`, and
  records `{pid, socketPath, startedAt, version}`. A second runtime exits
  with code 3. A lock whose pid is dead is reclaimed. The lock is also what
  makes attaching possible: when a live lock exists, the supervisor connects
  to that socket instead of spawning a new runtime.
- **Framing.** One JSON message per line, at most 64 MiB. A tagged codec
  (`$ak`) keeps `Date`, `Uint8Array`, and `undefined` intact, matching what
  Electron's structured clone delivered before.
- **Methods.** A method name is the IPC channel string, and the params are
  the renderer's argument list (181 channels in `RUNTIME_CHANNEL_KEYS`).
  Calls the desktop makes outside the renderer contract are
  `internal:<module>.<fn>`, for the modules `pluginStore`, `plugins`,
  `clientFacade`, and `environmentService`. Calls the runtime makes to the client
  are `client.browserTool`, `client.workItems`, and the notification
  `client.closeSessionTabs`. A client advertises the capabilities it
  serves (`browser`, `workItems`) in `hello`.

### Events, replay, snapshots

- Every bus event (with its Phase 0 seq) is written to a ring buffer of
  **5000** events (`AGENTKEEPER_RUNTIME_EVENT_BUFFER` overrides this). The
  buffer is persisted in SQLite tables `runtime_events` and
  `runtime_event_log_state` (core migration 020). Writes are coalesced on
  the next macrotask. On restart, seq resumes after the last persisted
  event.
- `terminal.data`, `mobile.push`, and `mobile.sessionsChanged` are transient.
  They advance seq but are not replayed: terminals have their own scrollback,
  and mobile pushes are live-only.
- `runtime.subscribe({topics, since})` returns the events after `since`. When
  `since` is older than the buffer (`gap`) or newer than the runtime's last
  seq (`unknown-seq`), it returns `snapshot-required` together with a snapshot
  of pending approvals, live sessions with their agents, and queued messages
  per session. Live events published during the handshake are held until
  the reply is sent. The client also deduplicates by seq.
- If the desktop gets a snapshot after its first connection, it reloads the
  main renderer, which rebuilds every view from fresh queries, and sends
  `runtime:status {state:'resynced'}`.

### Lifecycle

- The desktop starts the runtime before it creates the window, and stops it
  on quit. Quit sends `runtime.shutdown`, falls back to SIGTERM, and sends
  SIGKILL after 8 seconds. Quit waits for the runtime's own shutdown (prune,
  cost-ledger flush, run teardown) to finish.
- Unless it is set to keep running, the runtime exits when its stdin closes
  (`exitWithParent`) or when a desktop that attached later is gone, so killing
  the desktop does not leave it orphaned. See `docs/runtime/keep-running.md`.
- On a crash, the supervisor restarts the runtime with backoff (250 ms,
  doubling, capped at 10 s) and reconnects. The client catches up from its
  last seq. More than 5 crashes in 60 s reports `failed`. The renderer shows
  a toast for `restarting`, `failed`, `resynced`, and reconnected
  (`runtime:status`), and invalidates its queries when the runtime is back.
- Workers that the runtime forks (the usage scan and the debug DB query) exit
  when their IPC channel disconnects.

### Migration inventory

**Moved to the runtime process** (all of it touches SQLite, harnesses, or
session state, so it moved together). The handlers are in
`runtime/handlers.ts`, and startup and shutdown are in
`runtime/daemon-services.ts`. This covers sessions, agents, queue, approvals,
projects, project actions, worktrees, task cleanup, roles, agencies, skills,
commands, plans, progress, policy, workflows, usage, pricing, models,
drafts, stats, terminals, harnesses and harness updates, diffs, review
notes, git, fs search, remotes detection, settings writes, reset, and dev
migrations. It also covers the plugin registry and plugin storage tables
(`plugin-store.ts`), remote tokens and the audit log (`remote/tokens.ts`),
the remote service logic (`remote/service.ts`), the debug DB query, harness
diagnostics, and the event log.

**Stays in the desktop**, because each item needs Electron or a window:

| Stays | Why |
| --- | --- |
| Windows, menus, zoom, appearance, file pickers, notifications | Electron UI |
| Browser pane, CDP host, `browser-tools.ts` executor | Needs `webContents` |
| Links (`links.ts`) | Native dialogs. It asks the runtime for live dev-server URLs |
| Voice | Mic, OS speech, keychain-backed keys |
| App updater | electron-updater |
| Plugin host, sandbox, loader, native broker, `fs.watch` | Plugin iframes are renderer-hosted. Plugin rows and KV live in the runtime (`pluginStore`). Changed by the plugin placement work below |
| i18n for menus and dialogs | Native strings. The runtime keeps its own locale and is told about changes |
| Screenshots and app state (`window-tools.ts`), speech for the phone (`voice/companion-port.ts`) | Window and desktop engines. The runtime asks for them through `client.windowTool` and `client.voice` |
| Dev CLI socket (`agentkeeper-cli.sock`) | Plugin dev loop |

**Runtime → client callbacks**:

| Callback | Used by |
| --- | --- |
| `client.browserTool(request)` | Agent `browser_*` tools. The tool schemas, URL validation, caller resolution, eval approval, and evidence attach stay in the runtime (`runtime/browser-agent-tools.ts`). Page operations run in the desktop |
| `client.closeSessionTabs` (notification) | Session close or termination |
| `client.workItems(op, ...args)` | Work-item providers, which are plugins and run in the desktop |
| `client.windowTool(request)` | MCP debug tools that need a window (screenshot, app state) |
| `client.voice(request)` | Phone voice routes that need a desktop speech engine |

`main/index.ts` never imports `db/`, `agent.ts`, or the runtime handlers.
`runtime/electron-boundary.test.ts` asserts this, and the live check also
confirmed it: only the runtime pid has the database file open.

### Tests

- `apps/desktop/runtime`: framing, peer, event-log (replay and snapshot-required),
  lock contention and stale reclaim, socket and directory permissions, server
  and client (handshake, auth, replay, reconnect, gap → snapshot), and the
  Electron boundary. 7 files, 49 tests.
- Desktop: the boundary guard now also covers the daemon modules and asserts
  that the desktop graph never reaches `db/`. A handler test checks that the
  served channels equal `RUNTIME_CHANNEL_KEYS`. An event-store test runs
  against real SQLite, and `mcp-server.test.ts` runs through the in-process
  runtime transport.

### Deferred

- **Physical move of domain modules into `apps/desktop/runtime`.** This needs
  Node-ABI native builds (Phase 3). Until then the daemon is built from
  `apps/desktop/src/main`.
- ~~Settings file~~ and ~~cancelling browser tools~~: done in the server
  runtime work below.
- ~~Plugin secrets~~: they go through `SecretsBackend` since the plugin
  placement work below.
- ~~Remote servers in the runtime~~: done in Phase 2 below.
- **Named-pipe permissions on Windows.** No ACL is set beyond the defaults,
  and the token is the only gate.
- **Peer credentials.** There is no `SO_PEERCRED` check (no Node API). This
  is covered by the directory and socket modes plus the token, as described
  above.
- ~~Attach is not exposed in the UI~~: done with the setting that keeps agents
  running (`docs/runtime/keep-running.md`). Gaps: no login item, so it ends with
  the login session; nothing restarts it after a crash while the app is closed;
  and Windows is untested.

## Server runtime: what landed

The runtime now runs headless on a server, one instance per OS account, and
the desktop connects to it over SSH.

### Decided model

- One runtime per OS account plus optional named profiles. No shared runtime
  and no registry: an account's runtime is found from its paths alone.
- Linux paths follow XDG: data in `$XDG_DATA_HOME/agentkeeper[/profiles/<p>]`,
  systemd's socket in `$XDG_RUNTIME_DIR/agentkeeper/<profile>.sock`. A runtime
  that systemd did not hand a socket listens in `<data>/runtime/`, because
  logind deletes the other folder after logout. macOS data stays in
  `~/Library/Application Support/AgentKeeper`, shared with the app.
  `apps/desktop/runtime/src/instance.ts` resolves both.
- The desktop drives the local runtime and any number of servers, each
  `ssh user@host [profile] [remote command]`, all at once (Phase 4).

### Pieces

- **CLI** (`main/runtime/cli.ts`, built as `out/main/agentkeeperd-cli.js`):
  `run`, `connect --stdio`, `status`, `stop`, `service
  install|uninstall|status|print`, `admin enable|disable|list`, `version`.
  `connect --stdio` (`apps/desktop/runtime/src/bridge.ts`) starts the runtime if
  needed (through an installed service first), proves its identity,
  authenticates, writes one `runtime.bridgeReady` frame, then pipes bytes.
- **Handshake** (protocol 2): `runtime.challenge` → both sides prove they
  hold the token with an HMAC over both nonces (`apps/desktop/runtime/src/auth.ts`).
  The token never crosses the wire. Any other method before authentication
  drops the connection. A version mismatch returns -32004 with both versions,
  and the client stops retrying (`failed` state).
- **Services** (`apps/desktop/runtime/src/cli/service.ts`): systemd user units with
  socket activation (`LISTEN_FDS`), profile templates `agentkeeperd@.service`,
  a root-installed system template with `User=%i` for `admin enable`, and a
  launchd LaunchAgent.
- **Packaging** (`scripts/runtime/package-server.mjs`): a tarball with pinned
  Node 24.15.0 (same ABI as Electron 41's Node), the bundled main output, and
  natives installed for that Node. Linux builds run in Docker.
- **Secrets**: keytar when it works, otherwise `secrets-file.ts` (AES-256-GCM
  file, key from `AGENTKEEPER_SECRETS_KEY_FILE`, a systemd credential, or a
  generated 0600 key file). Never plaintext.
- **Settings ownership** (`shared/settings-ownership.ts`): every `AppSettings`
  key is owned by the runtime or the client, and a test checks the table is
  complete. Runtime settings change only through `settings.update({patch,
  baseRevision})`. Writes are atomic, carry a revision, emit
  `settings.changed`, and fail with -32010 on a stale revision. Client
  settings live in `client-settings.json` and were migrated once from the old
  file. The client reports its locale to the runtime on connect.
- **Cancellation**: `$/cancelRequest {id}` in both directions. Handlers get an
  `AbortSignal`, and a disconnect aborts everything in flight. Browser tools
  now stop when the agent's call is cancelled.
- **Degradation**: browser agent tools exist only while a connected client
  advertises `browserAgentTools`. Other Electron-only features stay on the
  desktop.
- **Desktop**: Settings → General → Machines, a footer pill when there are
  servers, typed remote paths in Add Project, backoff reconnect (0.5–30 s)
  with seq replay (`main/runtime-ssh.ts`).
- **Lab** (`scripts/runtime-lab/`): Docker lab with alice, bob, carol, an
  `/opt` install and a per-user install, a systemd variant, a stub harness,
  and `smoke.mjs` (14 checks). `apps/desktop/scripts/runtime-ssh-e2e.cjs`
  drives the real desktop against the lab.

### Connection reliability and upgrades

- **Reconnecting** (`apps/desktop/runtime/src/client.ts`). Four ways for an attempt to
  end left no retry behind: a stream that closed before the peer listened, an
  stdout EOF without a close, a state listener that threw, and a dial that
  never settled. All leave no ssh process and no further attempts, which is
  what a desktop on a real VM showed after its units were restarted. The
  original trigger was not captured: the lab recovered from that sequence even
  with the old client. Each attempt now has one exit (`end()`) and a deadline.
- **Permanent failures** are `RuntimePermanentError` with a `kind` (`auth`,
  `host-key`, `not-installed`, `runtime-older`, `runtime-newer`). They stop the
  loop until `reconnectNow()`. `runtime-ssh.ts` classifies ssh's exit code and
  stderr. Everything else is retried without limit, at most 30 s apart.
- **Dead connections**: `heartbeat` probes an idle SSH connection, and `wake()`,
  called on Electron's `resume` for every connection, probes or redials at once.
- **Per runtime**: `RuntimeConnections` keeps the state, failure, and `outdated`
  of each connection. **Retry now** acts on one; for an environment it first asks
  the managing runtime for the current address.
- **Compatibility**: `ServerHello.methods` lists what the runtime serves.
  `shared/runtime-contract.ts` is the checked-in list the desktop compares it
  with (`checkCompatibility`), and `runtime/contract.test.ts` fails when the two
  drift. `RuntimeClient.supports(method)` answers for one method. Removing or
  changing a method still needs a `PROTOCOL_VERSION` bump; adding one does not.
- **`agentkeeperd upgrade`** (`apps/desktop/runtime/src/cli/upgrade.ts`): trial run, hold
  file (`<install>.upgrading`), stop, folder swap, restart, rollback with the
  database copy. As root it runs every per-account step as that account.

### Remaining gaps

- **`upgrade` on macOS** finds processes with `ps` and restarts the LaunchAgent,
  but only its sequence is tested, not a real LaunchAgent.
- **launchd and macOS servers** are written but not verified on a real
  second account. Neither is a Linux VM outside Docker.
- **Windows** has no server story (no service, no SSH bridge testing).
- **Admin template profiles.** `admin enable` runs only the default profile.
- **Admin template and user service.** A user service and the admin template for the same
  profile conflict through the lock, by design.
- ~~Plugins run only in the desktop~~: done in the plugin placement work below.
- ~~Pairing and device keys~~: done in Phase 2 below. The desktop still
  reaches a server over SSH, not with a device key.

## Phase 2: what landed

The phone and MCP servers run inside the runtime, so they work on a headless
server and with no desktop window open. Devices pair with their own key.

- **Servers** (`main/remote/index.ts`, started by `runtime/daemon-services.ts`).
  Debug tools that read logs, diagnostics, or the database run in the runtime.
  Screenshot and app-state tools are listed only while a connected desktop
  offers them. Voice routes that need a desktop engine answer "unavailable"
  when there is none. Pushes go through the event bus.
- **Transport.** A runtime on a server never serves plain HTTP. The
  opt-in for old phone builds exists only on a local desktop
  runtime.
- **Pairing** (`remote/pairing.ts`, `remote/devices.ts`). `agentkeeperd pair`
  or Settings → Sharing & access creates a one-time code. The device registers
  a P-256 public key and signs a challenge on every later connection to
  `/device` (`remote/device-server.ts`). `agentkeeperd devices` lists and
  revokes. Wire protocol: `docs/runtime/device-protocol.md`.
- **Scopes** (`remote/device-methods.ts`). Every device method is listed with
  the scope it needs, and an unlisted method is refused. `admin` covers
  devices, secrets, runtime settings, project-action trust, automation
  approval, and plugin installs. Bearer tokens never get it.
- **Maximum session access** (`main/access-ceiling.ts`,
  `main/approval-access.ts`). A device without `admin` carries a ceiling
  (`read`, `ask`, `edit`) through every call it causes, and it is stored with
  queued messages. Checks sit in `agent.ts`, the orchestrator, project
  actions, and the approval broker, not in the device adapter, so a new entry
  point inherits them.
- **Schema**: core migration 021 (devices, audit device columns, the ceiling
  on queued messages).

Threat model and known limits: `docs/security/runtime-access.md`.

### Remaining gaps

- The iOS app pairs with its own key per runtime and saves several runtimes. The
  Secure Enclave, the camera, and background reconnects still need a check on a real
  iPhone.
- The device protocol has no event replay. A device refetches after it
  reconnects.
- `/device` pins the runtime's own certificate, so it does not work behind a
  proxy that terminates TLS.
- Bearer tokens with the `control` scope keep their full session access.

## Phase 5: remote previews, what landed

Details: `docs/runtime/remote-previews.md`.

- **Streams over the connection** (`apps/desktop/runtime/src/stream-mux.ts`,
  `forward.ts`): `forward.allow`, `forward.revoke`, and `forward.connect`
  requests, plus `forward.data|end|reset|credit|ack` notifications. They work on
  any transport that carries the RPC peer. No protocol version change: an older
  runtime answers "method not found" and the page fails to load.
- **Desktop** (`main/runtime-ports.ts`, `main/socks-gateway.ts`):
  one `RuntimePorts({ id, label, connection })` per server. `main/index.ts`
  opens it with the server's connection and closes it when the connection is
  edited, turned off, or removed. A dropped connection keeps its tabs and
  forwards. A tab uses the runtime of its session, and `BrowserHost.create`
  refuses any other. `runtimePorts(runtimeId)` throws for a server without a
  connection, so its `localhost` never falls back to this computer.
- **Links** carry the runtime they came from: the session on screen, or the
  nearest `data-runtime-id`. A link that main receives without a click counts
  as this computer's.
- **Browser tabs** keep their original URLs. `BrowserTab` has `machine` and
  `blockedPorts`.
- **Folder dialog**: `projects.browseFolders(runtimeId, path, filter?)`. One
  dialog browses whichever machine was chosen.

Gaps: UDP is not forwarded, a server's port must be declared in its project
action, and remote tabs do not use the system proxy for other sites.

## Plugin backend placement: what landed

`backend_placement` in the plugin manifest is `client` (the default), `runtime`, or
`both`. GitHub and Jira declare `runtime`. For authors see
[Where the backend runs](../plugins.md#where-the-backend-runs).

- **One engine, two hosts.** `plugin-engine.ts` installs, updates, and runs plugins
  without Electron. The desktop runs it with the Chromium sandbox
  (`desktop-plugins.ts`), and the runtime with a locked-down Node process
  (`runtime/plugin-service.ts`, `plugin-node-sandbox.ts`). Manifest, archive, broker,
  and network checks are the same code.
- **Routing.** `plugin-manager.ts` on the desktop decides which side gets a package and
  which side answers. It talks to the runtime through the `plugins` module. There is one
  manager per runtime over a shared desktop engine (`pluginsOn(runtimeId)`). The local
  runtime's copy replaces a client-only copy of the same plugin; a server's does not.
- **Transfer.** The desktop keeps reviewed packages in `<userData>/plugins/library`. It
  sends them in 4 MiB chunks, and the runtime checks size and SHA-256 before it opens
  the package. `PluginRecord.runtimeState` reports `missing`, `older`, `unsupported`,
  or `unreachable`.
- **State.** Runtime plugins keep their rows and storage in the runtime's database and
  need no migration. Client plugins moved out of it to files under
  `<userData>/plugins/client-data`, once, the first time the desktop connects to its
  local runtime.
- **Secrets.** `createPluginSecrets` stores entries as `plugin:<id>:<key>` in
  `SecretsBackend` and moves the old per-plugin keychain services over.
- **Setup on a server.** A setting's `kind` says whether it is plain, machine-specific, or
  secret. `plugin-settings-copy.ts` offers a server only the plain ones it lacks.
  Secret settings go through `plugins.setSecret` to one machine's `SecretsBackend`, and
  `PluginRecord.setup` reports what is missing without values. See
  [Setting up a plugin on another machine](../plugins.md#setting-up-a-plugin-on-another-machine).
- **Events and work items.** The runtime publishes `plugin.ui` and `plugin.event` as
  transient topics. Its work-item registry asks its own plugins first, then the
  client's through `client.workItems`.

### Remaining gaps

- Plugin storage, such as Jira's project mappings, is not copied to a server, by design.
- A manifest cannot declare a program it needs, so a missing CLI shows up only when the
  plugin uses it.
- With no user namespaces, as in most containers, a server relies on the Node lockdown.
- Packages are identified by SHA-256 only. Publisher signatures do not exist yet.
- Phone clients do not show plugin views. Paired devices cannot call plugin methods:
  the `plugins` module is internal to the desktop's connection, and plugin events reach
  only devices with the `admin` scope.

## Phase 4: identity and routing contract

The desktop holds one connection per runtime: the local one plus every saved
SSH connection, all in parallel. This section is the contract later work
builds on.

### Identity

- **`RuntimeId`** names a connection on this desktop. The local runtime is
  always `local`. A saved SSH connection has an id of the form `rt-xxxxxxxx`
  that never changes while the connection exists, even when its target is
  edited.
- An entity is `(runtimeId, id)`. In the renderer that pair is one opaque
  string, a **runtime ref**: `<runtimeId>~<raw id or path>`, for example
  `rt-1a2b3c4d~/home/alice/app`. Sessions, agents, harness session ids,
  projects, worktrees, plans, approvals, queued messages, terminals, action
  runs, and cleanup runs are all refs. A Vue Query key, store key, draft, tab,
  event, notification, or route param made from one can therefore never
  collide with another runtime's.
- Names that only mean something inside a scope stay raw: harness, model,
  role, agency, skill, and MCP server ids, transcript message uuids, and paths
  relative to a worktree.
- `apps/desktop/src/shared/runtime-identity.ts` has the only functions that
  build or take apart a ref: `runtimeRef`, `runtimeOf`, `rawOf`,
  `displayPath`, and `scopeRef`. `scopeRef(runtimeId, null)` is the "no
  project" scope of one runtime.
- The runtime never sees a ref. Its RPC surface, database, and events are
  unchanged.

### Routing

- `apps/desktop/src/main/runtime-routes.ts` has one entry per runtime channel
  and one per event topic. An entry says which strings in the arguments,
  result, or payload are refs. The types require every field whose name looks
  like an id or a path to be declared as `ref` or `raw`, and a new channel
  without an entry does not compile.
- `apps/desktop/src/main/runtime-router.ts` finds the runtime from the refs in
  the arguments, removes the prefix, calls that runtime, and adds the prefix
  to the result. A raw id, an unknown runtime, or refs from two runtimes in
  one call is an error. There is no default runtime and no fallback.
- Calls that name no entity (harnesses, models, usage, runtime settings) take
  a `RuntimeId` as their first argument.
- Runtime events reach the renderer with refs in the payload and the
  `RuntimeId` as an extra callback argument.
- Main-process code uses `callRuntime(runtimeId, method, params)` and
  `runtimeModule(name, runtimeId)`. `pluginsOn(runtimeId)` is the
  same for plugins, whose calls take a `RuntimeId` first. The phone
  and MCP servers run inside each runtime and see only that one.
- Only the local runtime is offered this desktop's window tools and speech
  engines.

### Query keys

The first segment of a runtime-owned query key is the `RuntimeId`; keys for
this desktop's own data start with `client`. `[runtimeId]` therefore
invalidates everything from one runtime and nothing else.

## Phase 4: what landed

- **Connections** (`main/runtime-connections.ts`): one entry per runtime with
  its own client, event sequence, last known results, and state. Adding,
  editing, disabling, or losing one does not touch the others. Two connections
  that reach the same runtime are refused.
- **Replay and snapshots** are per runtime. A snapshot refreshes the views of
  that runtime instead of reloading the window.
- **Disconnected servers** answer list calls (projects, sessions, agents,
  approvals) from the last results, which are also kept on disk per server
  (`main/runtime-cache.ts`). Every other call fails with
  `RuntimeOfflineError`. The
  renderer marks their entries and turns off actions.
- **Merged views**: sessions, Inbox, and usage read every listed runtime.
  `MachineLabel` names the machine once there is more than one. Usage adds up
  the same model or work item across machines and keeps projects apart.
- **Linked projects** (`renderer/lib/linkedProjects.ts`): copies are linked by
  the normalized `origin` URL, on any git host. When one runtime has two clones
  of a repository, its projects are not merged into one entry, because there
  is no telling which clone a copy elsewhere belongs to.
- **New sessions**: the project decides the runtime, and **Run on** picks among
  its copies. The last choice is remembered per linked project. Moving a draft
  to another machine makes a new draft there with that runtime's defaults and
  carries the text over.
- **Plugins**: every machine runs its own copies at once. Plugin and work-item calls
  name the machine. Views get it from a `machine` query parameter, the session, or the
  last choice, and offer a menu when several machines have the plugin
  (`renderer/lib/pluginMachines.ts`). UI contributions and plugin events carry the
  `RuntimeId`, or `null` for plugins the desktop runs itself.
- **Migration**: the saved single connection becomes the first server and
  keeps its data. Drafts live in each runtime's database and need no change.
  Tabs, dismissed Inbox entries, and scopes in local storage did not say which
  runtime they meant, so each is kept for the local runtime and for the saved
  server (`renderer/lib/runtimeStorage.ts`).

### Project remotes

Copies of a project on several machines are linked by their Git remotes. Each
runtime reads them again when it starts and when a client asks for its project
list, at most every 30 seconds and always after answering
(`main/project-remotes.ts`). A folder that is missing or that Git cannot read keeps
its saved remotes. Changes go out as the event topic `projects.changed`
(`window.agentkeeper.projects.onChanged`). URLs are saved without credentials.

### Remaining gaps

- **Project remotes** changed in a terminal show up after a window gets focus or
  lists projects, up to 30 seconds later, not at once.
- **Daily usage** of machines in different time zones is put on the day it
  mostly covers.
- **Desktop plugins** see this computer's projects only.
- **Certificate files** for a server's phone or MCP endpoint are typed as paths
  on that server; the file picker works for this computer only.

## Automatic workflow runs: what landed

Details: `docs/workflows.md`.

- **In the runtime.** `workflowDispatcher` starts and stops with the runtime
  (`runtime/daemon-services.ts`), so schedules fire on servers and in a local
  runtime that keeps running, with no client. Approvals and history are rows of that
  runtime's database (migration 022).
- **Provider events** of plugins on either side go through
  `runtime/provider-events.ts`, to task cleanup and to the dispatcher.
- **Channels:** `workflows:configure` turns automatic runs on or off,
  `workflows:gates` lists waiting gates. `configure` is the one channel besides
  `dev:runMigrations` that `runtime.call` refuses even to admin devices. Another computer's desktop, paired
  with the `owner` scope, can use it.
- **Devices:** `workflows.gates` (read) and `workflows.decide` (control). Approving
  needs full access.

### Remaining gaps

- The iOS app does not show waiting gates, and nothing is pushed for one.
- MCP and older bearer tokens cannot answer gates.
- A schedule does not resume a suspended environment.
- Events that happen while a plugin is not running are lost.
