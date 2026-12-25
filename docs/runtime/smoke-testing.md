# Smoke testing the server runtime

This checklist covers a remote runtime and several runtimes on one server.
Part 1 runs automatically. Parts 2 to 10 are manual, and each step lists what
you should see. Run them from the repo root unless a step says otherwise.

Background: [running-a-server.md](running-a-server.md).

## The lab

`scripts/runtime-lab/` builds a Debian container with sshd and four users:

| User | uid | Install | Notes |
| --- | --- | --- | --- |
| alice | 1001 | `/opt/agentkeeper` (on `PATH` through `/usr/local/bin`) | |
| bob | 1002 | `/opt/agentkeeper` | |
| carol | 1003 | per user, `~/.agentkeeper/runtime/<version>` (not on `PATH`) | uses the encrypted-file secrets backend |
| erin | 1004 | `/opt/agentkeeper` | a fresh account; the smoke run deletes her `~/.claude` and runtime data first |

Every user has the git identity `<user> (lab) <user@lab.invalid>`, a clone
of the shared repository `/srv/git/demo.git` at `~/src/demo`, and a home
folder with mode 0700.

There are two variants:

| | Container | SSH port | Host aliases | Use for |
| --- | --- | --- | --- | --- |
| plain | `agentkeeper-lab` | 2222 | `lab-alice`, `lab-bob`, `lab-carol` | everything except services |
| systemd | `agentkeeper-lab-systemd` | 2223 | `lab-sd-alice`, `lab-sd-bob`, `lab-sd-carol` | `service install`, `admin enable`, restarts |

By default the image runs the **stub harness** (`AGENTKEEPER_STUB_HARNESS=1`),
so no Claude or Codex login is needed. The stub streams a short reply and
reacts to keywords in the prompt:

- `approval` asks to run `whoami` and reports `whoami: <user>`.
- `commit` asks to commit a file in the project and reports the author.
- `slow` streams for several seconds, which is useful when testing reconnects.

### Remote previews

`node scripts/previews-e2e/run.cjs` (from `apps/desktop`, after `pnpm build`)
needs the plain lab. It starts one dev server in the lab and one on this
computer, on the same port, and connects alice, bob, and the local runtime to
one window. It checks through the real app that each session reaches only its
own machine: folder browsing, project actions, web sockets, cookies,
redirects, agent tools, load, reconnects, and turning one server off. Set
`AGENTKEEPER_LAB_NAME` to use a second lab.

### Bring up the lab

```sh
node scripts/runtime/package-server.mjs --arch arm64   # x64 on Intel; needs Docker
scripts/runtime-lab/lab.sh build
scripts/runtime-lab/lab.sh build --systemd
scripts/runtime-lab/lab.sh start
scripts/runtime-lab/lab.sh start --systemd
scripts/runtime-lab/lab.sh status
```

Expected: both images report `built agentkeeper-lab:<variant> from
agentkeeperd-<version>-linux-<arch>.tar.gz`, and `start` prints
`agentkeeper-lab is up on 127.0.0.1:2222` (2223 for systemd).

`start` creates a lab key and `scripts/runtime-lab/.state/ssh_config`. To use
the lab from your own terminal and from the desktop, put this line at the
**top** of `~/.ssh/config`:

```
Include /absolute/path/to/agentkeeper/scripts/runtime-lab/.state/ssh_config
```

Then `ssh lab-alice whoami` prints `alice`. `lab.sh ssh alice` works without
the Include line. A lab started with `AGENTKEEPER_LAB_NAME=mine` keeps its state in
`.state-mine` instead, and the desktop scripts follow the same variable.

To use your own key instead, run `scripts/runtime-lab/lab.sh add-key ~/.ssh/id_ed25519.pub`
and restart the lab.

To run a second lab beside the default one, set `AGENTKEEPER_LAB_NAME=mine` and
`AGENTKEEPER_LAB_PORT=2300` for `lab.sh`, `smoke.mjs`, and the e2e scripts. It uses
containers `mine` and `mine-systemd` on ports 2300 and 2301. For the
systemd variant, pass `--container mine-systemd --prefix lab-sd` to `smoke.mjs`.

Other commands: `lab.sh stop [--systemd]`, and `lab.sh reset [--systemd]`,
which also deletes the lab key and `known_hosts`. Rebuilding the image gives
every user empty data.

## 1. Automated smoke run

```sh
node scripts/runtime-lab/smoke.mjs
node scripts/runtime-lab/smoke.mjs --container agentkeeper-lab-systemd --prefix lab-sd
```

Expected: `24/24 checks passed` for the plain lab and `26/26` for the systemd lab.
The upgrade checks leave the container on a newer version, so run `lab.sh start` again before
repeating them. To run
one check: `--only kill-9-reconnect-recovery`.

| Check | What it proves |
| --- | --- |
| start-via-connect | `connect --stdio` starts each user's runtime (carol's from her per-user install) |
| isolated-instances | each runtime reports its own data folder |
| owner-and-uid | the runtime runs as the SSH account |
| cross-user-socket-denied | bob gets EACCES on alice's socket, token, and data folder |
| lock-one-runtime-per-profile | a second `run` for the same profile exits 3 |
| profiles-separate | `--profile work` is a separate process and folder |
| session-approval-over-ssh | a session asks for approval, the client allows it, and the command runs as alice |
| git-identity-per-user | commits made by alice's and bob's sessions carry their own identity |
| event-replay-after-disconnect | a client that reconnects gets the events it missed |
| kill-9-reconnect-recovery | after `kill -9` the next connection starts a fresh runtime, replays events, and keeps the session |
| protocol-mismatch | an old `hello` and a newer runtime both fail with a clear protocol error |
| settings-revision-conflict | a settings write with an old revision is rejected |
| cancellation | `$/cancelRequest` and a disconnect abort in-flight work |
| secrets-encrypted-file | carol's secrets are in a 0600 encrypted file, and the value is not on disk in plaintext |
| harness-folders-on-first-run | on erin's first run, the harness CLI the runtime starts (a fake `claude`) gets her normal umask, `~/.claude/projects` and `plugins` come out 0755, and a two-turn session works |
| harness-folders-repaired | with those folders set to 0600, `status` warns with the `chmod` fix, and the next runtime start repairs them to 0700 and logs it |
| client-reconnects | the desktop's SSH client comes back after a runtime SIGKILL, a killed ssh process, a graceful stop, and a frozen host followed by wake-up |
| auth-failure-needs-retry | a refused login is tried once, reported as `auth`, and connects after a manual retry |
| service-stop-start-reconnect | (systemd) stopping the units, stopping the runtime, and starting the socket again leaves the client connected |
| handshake-lists-methods | the runtime reports its version and every method the desktop needs |
| status-warns-when-outdated | `status` warns once the files under a running runtime were replaced |
| upgrade-system-install | `upgrade` asks about open sessions, then moves every account to the new version, with a client reconnecting throughout |
| reachable-after-logout | (systemd) a runtime started outside a login answers after logind removed the account's `/run/user` folder |
| upgrade-rolls-back | a version that cannot start on real data is replaced by the old one, data intact |
| upgrade-rejects-bad-archives | a truncated archive, a wrong checksum, and a user without write access change nothing |
| upgrade-per-user-install | carol upgrades her own install without root |

The desktop side has its own end-to-end script. Run it after `pnpm build`
with the plain lab running:

```sh
cd apps/desktop && node scripts/runtime-ssh-e2e.cjs [--target=lab-bob] [--shots=/tmp/shots]
```

It uses the local runtime and two servers at once: the account's default
profile (Alpha) and its `work` profile (Beta). Expected: 14 `PASS` lines.

| Check | What it proves |
| --- | --- |
| local-runtime | the app starts with this computer only |
| second-instance-names-owner | a second copy of the app says which process has the data folder |
| add-two-servers | adding servers neither restarts the local runtime nor reloads the window, and a local session keeps streaming |
| duplicate-refused | a second connection to the same runtime is refused |
| same-path-on-two-servers | one path on two servers is two projects |
| run-on | copies with one git remote are one entry, and **Run on** moves the draft with its project |
| same-raw-id-three-times | three sessions with the same id wait for approval at once, and each decision runs on its own machine |
| raw-id-refused | an id without a machine is an error, not a guess |
| drop-one-mid-session | a server that drops is shown as disconnected and refuses changes, while the others keep working |
| reconnect-catches-up | the missed events and the open approval are there after a reconnect |
| reconnects-after-runtime-kill | a killed server runtime comes back by itself, and waking the computer is harmless |
| auth-failure-retry | a refused login stops and explains one server while the other keeps working, and **Retry now** connects it |
| restart | saved servers reconnect by themselves |
| remove-one | removing a server takes its entries away and leaves the rest connected |

To run beside another lab, give yours a name and port. `lab.sh` and the
desktop script both read the name:

```sh
export AGENTKEEPER_LAB_NAME=mine AGENTKEEPER_LAB_PORT=2300
```

If you ran `smoke.mjs` on the plain lab first, run `agentkeeperd stop` as the
target user before this script. The upgrade checks restart the runtime as root,
which cannot read the user's environment in an unprivileged container, so the
runtime comes back without the stub harness.

Plugin placement has another one. It installs three small fixture plugins (`client`,
`runtime`, and `both`), connects to the lab, and checks where each backend runs and where
its secrets go. **It deletes the target account's AgentKeeper data first**, so point it
only at a lab user:

```sh
cd apps/desktop && node scripts/plugin-placement-e2e.cjs [--target=lab-alice] [--shots=/tmp/shots]
```

Both runtimes stay connected throughout, so every check on the server also shows that this
computer's copy is left alone.

Expected: `PASS` for local-placements, renderer-bundle, missing-on-server,
install-on-server, side-by-side, view-machine, server-data, server-secret, server-restart,
older-on-server, copy-settings, setup-notice, and secrets-stay. The
last lines name the confinement the server's sandbox used. In Docker that is usually the
Node lockdown only.

Workflow schedules have one that needs a desktop build, and the lab only for its server
part. It takes about two minutes, because the schedules wait for a real minute:

```sh
cd apps/desktop && node scripts/schedules-e2e.cjs [--target=lab-alice] [--shots=/tmp/shots]
```

Expected: `PASS` for offer-accepted, fires-without-app, edit-pauses, gate-waits,
offer-declined, off-does-not-fire, and with `--target` fires-on-server.

Device pairing has its own run, which needs a desktop build but no Docker:

```sh
cd apps/desktop && node scripts/device-e2e.cjs
```

It starts a headless runtime in a temporary folder, pairs devices through the
CLI, and checks scopes, session limits, and revocation.

The iOS app has one too. It needs a Mac with Xcode and an iOS simulator runtime, and
makes a simulator of its own:

```sh
cd apps/desktop && node scripts/ios-e2e.cjs [--shots=/tmp/shots]
```

It starts two headless runtimes in temporary folders and drives the app through a token
pairing, pairing again with a key, starting and following a session, denying and allowing
a command, switching computers, a runtime restart, and revocation. The unit tests are in
the `AgentKeeperRemote` scheme; run them on any simulator. CI only builds the app.

## 2. Connect the desktop to alice

1. Start the desktop (`pnpm dev`, or a built app).
2. **Settings → General → Machines**. It lists **This computer** as connected.
3. Start a long local session first, so you can see that it keeps running.
4. Choose **Add server**. Set **SSH destination** to `lab-alice`, leave the
   rest empty, and choose **Connect**.
5. Expected: the window does not reload, and the local session keeps
   streaming. The new row shows
   `alice on agentkeeper-lab · profile default · agentkeeperd <version>`, and
   the sidebar footer shows a server icon with a green dot.
6. On the server: `ssh lab-alice agentkeeperd status` lists
   `clients:   desktop`.
7. Bad target: add `lab-nobody`. Expected: its row shows the ssh error, and
   the other machines still work. Remove it.

## 3. Session and approval

1. Choose **New session**. In the draft, set **Run on** to alice's server, click
   the project button under the message box (**Choose project**), then **New
   project…**. Expected: a
   prompt titled **Open a project on the server** that names
   `alice@agentkeeper-lab`, not the Mac's folder picker.
   - Enter `/home/alice/nope` → **Use folder**. Expected: "/home/alice/nope
     does not exist on this runtime's machine", and the prompt stays open.
   - Enter `/home/alice/src/demo/README.md`. Expected: "… is a file, not a
     folder".
   - Enter `~/src/demo` → **Use folder**. Expected: the prompt closes, and the
     draft's project button reads **demo**.
   - Open the same menu → **Manage projects…** and choose alice's server.
     Expected: `demo` is listed
     with `/home/alice/src/demo`, and **Open project on the server** opens the
     same prompt.
2. Start a session in `demo`, set the permission mode to **Ask**, and send
   `please run approval`.
3. Expected: text streams in, then an approval card asks to run `whoami`.
   The Inbox shows the same approval.
4. Allow it. Expected: the reply ends with `whoami: alice`.
5. Send `please commit`, then allow. Expected: `committed as: alice (lab)
   <alice@lab.invalid>`. Check on the server:
   `ssh lab-alice git -C src/demo log -1 --format='%an <%ae>'`.
6. Deny an approval (prompt `please run approval` again, then **Deny**).
   Expected: the reply ends with `approval denied`, and nothing runs.

## 4. Add bob and check isolation

1. Settings → **Add server** → `lab-bob` → **Connect**. Expected: both servers
   are connected and alice's sessions stay listed under her machine's name.
   Bob's server has no projects or sessions of its own yet.
2. Add `~/src/demo` the same way (expected path `/home/bob/src/demo`), then
   run `please commit`. Expected: `bob (lab)
   <bob@lab.invalid>`.
3. Try to add `/home/alice/src/demo`. Expected: "This account cannot open
   /home/alice/src/demo" in the prompt, because bob cannot read alice's home
   folder.
4. On the server:

   ```sh
   ssh lab-bob 'ls /home/alice'                                   # Permission denied
   ssh lab-bob 'ls -l /run/user/1001/agentkeeper/' || true         # Permission denied (no such dir in the plain lab)
   ssh lab-alice 'ls -ld ~/.local/share/agentkeeper ~/.local/share/agentkeeper/runtime'
   # drwx------ ... alice alice ...
   ssh lab-alice 'ls -l ~/.local/share/agentkeeper/runtime'
   # agentkeeperd.sock srw-------, agentkeeperd.token -rw-------
   ```

5. Worktrees: in bob's `demo`, start a session with **New worktree**.
   Expected: `ssh lab-bob 'git -C src/demo worktree list'` shows a worktree
   under `/home/bob/src/demo--worktrees/` and nothing under alice's clone.
6. Choose **New session** and open the project menu. Expected: `demo` is one
   entry that lists both servers, and **Run on** offers both.

## 5. Per-user install (carol)

1. Settings → **Add server** → `lab-carol`, leave the command empty →
   **Connect**. Expected: **Not connected**, and the error mentions
   `agentkeeperd: command not found`.
2. Edit the server and set **agentkeeperd command on the server** to
   `~/.agentkeeper/runtime/<version>/bin/agentkeeperd` → **Connect**.
   Expected: `carol@agentkeeper-lab`.
3. Settings → Models & Harnesses → **Settings for** carol's server → any
   API-key field → save a value. Expected on the server:

   ```sh
   ssh lab-carol 'ls -l ~/.local/share/agentkeeper/runtime/secrets.*'
   # -rw------- secrets.enc.json, -rw------- secrets.key
   ssh lab-carol 'grep -c "<the value>" ~/.local/share/agentkeeper/runtime/secrets.enc.json'   # 0
   ```

## 6. Several clients and instances at once

1. Desktop A connected to `lab-alice` (from step 2).
2. Desktop B is a second instance with its own profile folder:
   `AGENTKEEPER_USER_DATA_DIR=/tmp/ak-b pnpm dev`. Connect it to
   `lab-alice` too. Expected: both windows show the same sessions. A message
   sent from B streams in A, and an approval allowed in A disappears in B.
3. Desktop C (`AGENTKEEPER_USER_DATA_DIR=/tmp/ak-c`) connects to `lab-bob`.
   Expected: it sees only bob's data, while A and B keep streaming.
4. Profiles: in desktop B add `lab-alice` again with the profile `work`.
   Expected: a second machine with no projects, while the first stays
   connected. On the
   server, `ssh lab-alice 'agentkeeperd status --profile work'` shows
   `/home/alice/.local/share/agentkeeper/profiles/work`.
5. `ssh lab-alice 'pgrep -u alice -fa "agentkeeperd-cli.js run"'` lists two
   runtimes, default and work. Bob has one.

## 7. Services and restarts (systemd lab)

```sh
ssh lab-sd-alice 'agentkeeperd service install && agentkeeperd service install --profile work'
ssh lab-sd-alice 'systemctl --user is-active agentkeeperd.socket agentkeeperd.service'
# active
# active
ssh lab-sd-alice 'agentkeeperd status | grep socket'
# socket:    /run/user/1001/agentkeeper/default.sock
```

1. **Socket activation.** Run `ssh lab-sd-alice 'systemctl --user stop agentkeeperd.service'`.
   Connect the desktop to `lab-sd-alice`. Expected: it connects, and
   `systemctl --user is-active agentkeeperd.service` is `active` again.
2. **Crash restart.** Run
   `ssh lab-sd-alice 'kill -9 $(agentkeeperd status | awk "/^pid:/ {print \$2}")'`. Expected: the desktop shows **Reconnecting**,
   then **Connected** within a few seconds with a new pid in `status`.
   Transcripts are intact.
3. **Linger and reboot.**
   ```sh
   docker exec agentkeeper-lab-systemd loginctl enable-linger alice
   docker exec agentkeeper-lab-systemd agentkeeperd admin enable bob --linger
   docker exec agentkeeper-lab-systemd agentkeeperd admin list
   # bob                  enabled  active
   docker restart agentkeeper-lab-systemd
   ```
   After the restart, with no SSH login:
   `docker exec agentkeeper-lab-systemd systemctl is-active agentkeeperd@bob`
   is `active`, and
   `docker exec agentkeeper-lab-systemd sh -c 'ps -o user,args -C node'`
   shows alice's default and work runtimes and bob's runtime.
4. **Admin template as the wrong user.** `ssh lab-sd-alice 'agentkeeperd admin list'`
   exits 2 with "admin commands must run as root".
5. **Lock against double start.** With bob's admin-template runtime running,
   `ssh lab-sd-bob 'agentkeeperd run'` exits 3 and names the pid that owns the
   data folder.
6. Clean up: `ssh lab-sd-alice 'agentkeeperd service uninstall; agentkeeperd service uninstall --profile work'`
   and `docker exec agentkeeper-lab-systemd agentkeeperd admin disable bob`.

## 8. Kill, disconnect, reconnect

1. Desktop on `lab-alice`. Start a session with `slow`.
2. While it streams, cut the network: `docker pause agentkeeper-lab`. After
   about 45 seconds (ssh keepalive), the footer dot turns amber, the session
   shows **Disconnected** and cannot be changed, and the settings row shows
   **Reconnecting**. A session on this computer keeps running.
3. `docker unpause agentkeeper-lab`. Expected: **Connected** again. The
   transcript contains everything the stub sent, with no gaps or duplicates.
4. `ssh lab-alice 'pkill -9 -u alice -f "agentkeeperd-cli.js run"'`.
   Expected: the desktop reconnects through `connect --stdio`, which starts a
   new runtime. The session is listed with status inactive and its full
   transcript. Send a message to resume it.
5. Upgrade mismatch: run `ssh lab-alice 'AGENTKEEPER_RUNTIME_PROTOCOL_OVERRIDE=99 agentkeeperd run --profile old' &`,
   then connect with profile `old`. Expected: **Not connected** with a
   message naming protocol 99 and the desktop's protocol, and no retry loop.
   Stop it with `ssh lab-alice 'agentkeeperd stop --profile old'`.

## 9. Real harness logins

```sh
scripts/runtime-lab/lab.sh build --real
scripts/runtime-lab/lab.sh start
ssh -t lab-alice 'curl -fsSL https://claude.ai/install.sh | bash && ~/.local/bin/claude'   # then /login
```

Install the CLIs in the image or in each home folder, and sign in as each
user. Then repeat parts 3 and 4 with the Claude or Codex harness. Expected:
usage and logins are separate per user, and `ssh lab-bob ls ~/.claude` does
not show alice's credentials.

## 10. A real Linux server or VM

The lab is one container. Run this pass on a real host before relying on it.

1. Copy the tarball and install to `/opt/agentkeeper` as in the server guide.
2. Create two accounts with your SSH keys, and set each one's git identity.
3. For each account, connect once in a terminal
   (`ssh user@host agentkeeperd version`) to accept the host key.
4. Repeat parts 2 to 4 and 6, with `user@host` as the destination.
5. Systemd parts: repeat part 7 without `docker exec`, using `sudo`, and reboot
   the host instead of restarting the container.
6. Network: close the laptop lid for a minute, then reopen it. Expected: the
   desktop reconnects and replays.

## 11. macOS second-user case

macOS keeps the runtime's data in `~/Library/Application Support/AgentKeeper`,
the same folder the desktop app uses.

1. Enable **Remote Login** for a second account (System Settings → General →
   Sharing) and add your key to its `~/.ssh/authorized_keys`.
2. Build a macOS tarball (`node scripts/runtime/package-server.mjs --platform darwin --arch arm64`)
   and, as the second user, untar it to `~/.agentkeeper/runtime/<version>`.
   Set the desktop's command field to
   `~/.agentkeeper/runtime/<version>/bin/agentkeeperd`.
3. Connect to `second@localhost`. Expected: the label is
   `second@<hostname>`, and the second account's data is separate from yours.
4. `agentkeeperd service install` as the second user writes
   `~/Library/LaunchAgents/com.agentkeeper.agentkeeperd.plist`. Expected:
   `launchctl print gui/$(id -u)/com.agentkeeper.agentkeeperd` shows it
   running after a logout and login of that account.
5. Opening the AgentKeeper app **as the second user** while its runtime is
   running gives a lock error. One runtime owns a profile at a time.

This case and launchd in general were not verified when the feature shipped.
Record what you see.
