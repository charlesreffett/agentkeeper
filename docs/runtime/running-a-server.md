# Running AgentKeeper on a server

`agentkeeperd` is the AgentKeeper runtime without the desktop window. It owns
sessions, harnesses, approvals, worktrees, and the database. The desktop app
connects to it over SSH or a paired HTTPS route.

## The model

- **One runtime per OS account.** Alice's runtime runs as `alice`, with her
  files, her git identity, her `gh` login, and her Claude or Codex login. Bob
  gets a separate runtime under his own account. Accounts never share a
  runtime, and nothing on the server tracks the list of runtimes.
- **Profiles** give one account more than one runtime, for example `work` and
  `personal`. Each profile has its own data folder, socket, and database.
- **The desktop connects over SSH.** It runs
  `ssh user@host agentkeeperd connect --stdio [--profile P]`. The command starts
  the runtime if it is not running, then forwards stdin and stdout to it.
  Nothing listens on a TCP port unless you turn on phone or MCP access.
- **Each user has their own clones.** Clone each project into your own home
  folder. Session worktrees are created from that clone, as they are on the
  desktop.

### Where things live

| | Linux | macOS |
| --- | --- | --- |
| Data folder | `$XDG_DATA_HOME/agentkeeper` (default `~/.local/share/agentkeeper`) | `~/Library/Application Support/AgentKeeper` |
| Profile data | `<data>/profiles/<profile>` | same |
| Socket | `<data>/runtime/agentkeeperd.sock`; with a user service, systemd's `$XDG_RUNTIME_DIR/agentkeeper/<profile>.sock` | `<data>/runtime/agentkeeperd.sock` |
| Lock, token, log | `<data>/runtime/agentkeeperd.{lock,token,log}` | same |
| Encrypted secrets (when there is no keychain) | `<data>/runtime/secrets.enc.json` and `secrets.key` | not used |

Setting `AGENTKEEPER_DATA_DIR` replaces the data folder. The socket then also
moves to `<data>/runtime/`.

The socket directory is mode 0700, the socket and token are mode 0600, and
each client proves it knows the token before the runtime answers anything
else. The runtime also proves it knows the token, so a client can tell when
something else is listening on the socket.

## Requirements

- Linux x64 or arm64 with glibc 2.36 or newer (Debian 12, Ubuntu 24.04, or
  later; the native modules are built on Debian 12), or macOS.
- `git`, and the harness CLIs you use (`claude`, `codex`, `opencode`) on each
  user's `PATH`.
- An SSH server that the desktop can reach with key authentication. The
  desktop runs ssh in `BatchMode`, so password prompts fail.

The tarball includes its own Node (24.15.0) and native modules. Nothing else
needs to be installed.

## Install

Desktop releases after 0.10.0 include
`agentkeeperd-<version>-linux-<arch>.tar.gz` for x64 and arm64, each with a
`.sha256` file. Download both files from the `desktop-v<version>` release into one folder and
check them:

```sh
sha256sum -c agentkeeperd-<version>-linux-x64.tar.gz.sha256
```

The server has the same version number as the desktop app it was released with.

For macOS, or to run unreleased code, build the tarball from a checkout (Docker
is needed for the Linux build):

```sh
node scripts/runtime/package-server.mjs --arch x64     # or arm64
# → dist/runtime/agentkeeperd-<version>-linux-<arch>.tar.gz and its .sha256
```

### System-wide (an admin installs once for every user)

```sh
sudo mkdir -p /opt/agentkeeper
sudo tar -xzf agentkeeperd-<version>-linux-x64.tar.gz -C /opt/agentkeeper --strip-components=1
sudo ln -sf /opt/agentkeeper/bin/agentkeeperd /usr/local/bin/agentkeeperd
command -v ak || sudo ln -s /opt/agentkeeper/bin/ak /usr/local/bin/ak
agentkeeperd version
# agentkeeperd <version> (protocol 2)
```

### Per user (no root needed)

```sh
v=<version>
mkdir -p ~/.agentkeeper/runtime/$v
tar -xzf agentkeeperd-$v-linux-x64.tar.gz -C ~/.agentkeeper/runtime/$v --strip-components=1
~/.agentkeeper/runtime/$v/bin/agentkeeperd version
```

Then either put `~/.agentkeeper/runtime/$v/bin` on your `PATH` in a file
that non-interactive SSH sessions read (for example `~/.bashrc` before its
"not interactive" return, or `~/.ssh/environment` if the server allows it), or
enter the full path as **agentkeeperd command on the server** in the
desktop's connection settings.

### The short name

`ak` is the same program as `agentkeeperd`, and this guide uses it for commands you type.
The install above adds it only if no other program on the server has that name. If `ak`
is missing or is something else, use `agentkeeperd` instead: every command works under
both names. An install from before `ak` existed gets `bin/ak` when you upgrade it, but a
system-wide one still needs the `ln` line above. Services, logs, and SSH connections
always use `agentkeeperd`.

## First run

```sh
ak up
```

`up` installs the [service](#running-it-as-a-service), starts the runtime, and asks two
questions: whether devices on the local network may connect, and whether to use
[a relay](relay.md) for other networks. SSH works whatever you answer. Run it again at any
time to change the answers; pressing Enter keeps what is set.

In a script, pass the answers as options. What you leave out stays as it is:

```sh
ak up --lan                     # or --no-lan
ak up --relay 'agentkeeper://relay?…'   # or --no-relay
ak up --yes                     # service only; opens nothing
```

`up` pairs nothing. When it is done, run `ak pair` for a phone or `ak pair
--computer` for another computer. The port stays closed until then.

If a runtime with open sessions is already running without the service, `up` asks before it
restarts it. Without a terminal it needs `--yes` for that. On Linux it also tries to keep the service
running after you log out, and prints the `sudo` command if that needs an administrator.
It installs no service where the desktop app runs the runtime, where an administrator
does, where the account has no service manager (as in most containers), or where
`AGENTKEEPER_DATA_DIR` is set.

```sh
ak status
# owner:     alice (uid 1001)
# host:      box
# profile:   default
# data dir:  /home/alice/.local/share/agentkeeper
# socket:    /run/user/1001/agentkeeper/default.sock
# pid:       4242
# version:   <version>
# protocol:  2
# started:   2026-12-24T10:00:00.000Z
# event seq: 0
# sessions:  0 open, 0 working
# clients:   none
# service:   installed, starts at boot
# network:   on, port 57372 opens when you pair a device
# relay:     none
# devices:   0 paired, 0 connected
```

You can also do without a service. `ak run` stays in the foreground until Ctrl-C,
`ak start` runs it in the background, and `ak stop` stops it. When
`connect --stdio` finds no runtime, it starts one in the background (through the
service if one is installed), and the runtime logs to `<data>/runtime/agentkeeperd.log`.

## Connecting the desktop

Open **Settings → Connections**, choose **Add Runtime**, and fill in:

- **SSH destination**: `alice@box`, an alias from `~/.ssh/config`, or `ssh://alice@box:2200`.
- **Name** (optional): what the app calls this machine. The default is
  `alice@box`, plus the profile if there is one.
- **Profile** (optional): for example `work`.
- **agentkeeperd command on the server** (optional): the path to `agentkeeperd` when it is not on
  the remote `PATH`, for example `~/.agentkeeper/runtime/0.10.0/bin/agentkeeperd`.

Choose **Connect**. This computer and every server you add stay connected side
by side. Adding, editing, or removing one, or losing its connection, does not
stop or reload the others, and agents on this computer keep running. The
switch next to a server turns its connection off without forgetting it.
Removing a server only removes it from this desktop: its sessions, projects,
and running agents stay on the server.

### HTTPS and SSH routes

To connect without SSH, create a link on the destination and paste all of it into
**Add Runtime → Remote link**:

- On a server, run `ak pair --computer --enable`.
- In the desktop app, open **Settings → Connections → This computer → Sharing &
  access** and create a link under **Another computer**.

The form shows the account, the addresses, and what the link allows before you add
it. A link works once, within five minutes, and contains a secret, so do not share
or save it. The desktop stores its key encrypted with the OS keychain.

The connection can do what an SSH connection can, including delegation setup, port
forwarding, plugins, and turning on [automatic workflow
runs](../workflows.md#automatic-runs). [What this grants](../security/runtime-access.md#another-computer)
explains the risk. Removing a runtime deletes its local key. Revoke the computer on
the destination under **Sharing & access** to end its access there.

Links made for a phone, including `--scopes admin`, still connect, but without
delegation setup, port forwarding, plugins, or turning on automatic workflow runs. A desktop paired before this version
has the same limits. Edit the runtime and paste a computer link to lift them.

If the two computers cannot reach each other directly, [run a relay](relay.md).

To add HTTPS routes to a saved SSH runtime, edit it and paste a fresh link.
To prefer HTTPS, move a paired address to the primary field and put the SSH
alias under backup routes. The runtime ID must match across all routes.

For Linux SSH targets, opt into automatic installation to download the
desktop's matching release and checksum via curl on the host. This requires
access to the GitHub release, sha256sum and tar. Each version has a separate
per-user directory. A new version takes effect on the next daemon start.
Existing system installs and running sessions are left alone.

### Backup routes

Once the desktop has connected to a daemon that reports a persistent runtime
ID, edit the runtime and enter **Backup routes**, one per line. For
example, use an SSH alias for the LAN as the primary target and a VPN alias
as the backup. Both must reach the same runtime profile using the same
remote command. The desktop keeps one entry for your sessions and projects.
Older daemons can still connect using a single target.

After a connection drops, retries start with the primary target and cycle
through the backups on temporary failures. SSH still authenticates each
connection. A route that refuses the login, has an untrusted key, or finds no
`agentkeeperd` is skipped while the others are tried. Retries stop once every route
refused, or when one reaches a missing or different previously saved runtime ID. Check
the address and profile before retrying.

While it uses a backup, the desktop looks for a better route: after a minute,
then less often, down to every 16 minutes, and shortly after the computer wakes.
It opens the better route and checks the runtime ID before leaving the backup, so
sessions see no interruption. It waits while a request is running or a page is
using a forwarded port. An open preview with a live connection therefore keeps
the backup in use until you close it. A better route that refuses your login or
reaches another runtime is not tried again until the connection drops or the
computer wakes.

The daemon stores its ID in `runtime/instance-id` inside the profile data
directory. Preserve it when moving the profile. When cloning a stopped
profile to make an independent runtime, omit that file from the copy so
the new runtime generates its own ID on first start.

### Starting or continuing a chat elsewhere

Enable balancing under **Settings → Connections** to start new project chats
on the connected copy with the fewest starting or running chats. This is a
desktop preference. A tie favors the usual runtime. Choose a specific
runtime in the composer to override the suggestion.

For an existing project chat, open the conversation menu and choose
**Continue on** for a connected runtime. If the project is not there yet, the menu says
**clone first**: check the repository address and the folder, then clone. The runtime
uses its own Git login and cannot ask for a password, so an address that works here may
need its SSH or HTTPS form there. A clone that fails leaves no folder behind. Projects
without a remote cannot be cloned this way.

Review and edit the original request and recent visible messages before saving
the new draft on the destination. Check for sensitive text. The destination uses its own harness defaults. Native session IDs, tool outputs and attachments
stay on the original runtime. The source chat is preserved and the draft is
not sent automatically.

Choose **Preview Git workspace transfer** before saving to include commits
missing from the destination and tracked edits. Both repositories must have
a shared commit. Check the file list before sending. The snapshot includes
staged and unstaged versions, which can contain sensitive data. Changes made
after preview are excluded.

Files that Git does not track yet are listed with a checkbox each. Names that suggest a
secret, such as `.env` or `*.pem`, start unchecked; this is only a guess, so look through
the list. Ignored files, repositories inside the project, and local changes inside
submodules stay behind. Everything together can be up to 12 MiB. New files that do not
fit are named in the preview and stay behind.

The destination creates a new worktree without running project setup.
The draft starts a solo chat there, leaving existing checkouts untouched.

### Delegation

**Add Runtime** connects your desktop to a runtime. **Delegation** controls
whether agents on one runtime can run workers on another and
[transfer commits](../session-orchestration.md#code). Discovery of harnesses,
cached models, and allowed projects is automatic. Existing discovery-only
permissions cannot run workers. Remove them before enabling delegation.

1. Connect as owner to both runtimes and enable **Session orchestration** in
   **Settings → General** on each.
2. In **Settings → Connections**, choose **+** on the source runtime’s card and
   select the destination. In the list, choose **Link**.
3. Choose **All current projects** or **Selected projects**. Each receiving
   runtime needs at least one project. New projects are excluded until you
   add them with **Change Access**. Enable the reverse direction
   only if both runtimes should be able to assign work to each other.
4. Updated destinations default to read-only workers in separate worktrees.
   Choose read-only, project editing or full access. Limited workers require
   Codex or Claude Code with a matching mode. The receiving runtime rejects
   unsupported modes. Only full access permits a further hop. Shared checkouts
   are a separate choice. Harness permissions do not isolate the OS account,
   and Git may still create worktrees and transfer committed code.
5. Review each account and HTTPS address. Expand the address to change it.
   The source needs to reach the destination directly. Each listening profile
   needs its own port on the same address (default 48736).
   Setup prefers an interface with a matching IPv4 prefix and tries up to
   15 subsequent ports if the default is busy on a new listener.
6. Check the access level before choosing **Enable Delegation**. Older
   destinations only support full access to the destination account. Project selection does not restrict file or
   credential access. Use **Test connection** to update the status.

Grants expire after 30 days without worker or Git activity. Automatic
discovery does not keep an unused grant alive. Set up delegation again
to restore access.

#### Read and change links

Connections shows a map once you have two runtimes. Each arrow is delegation:
the runtime it leaves can send work to the runtime it points to, with the access
on its label. How your desktop reaches a runtime is shown on its card. A dashed
line has a problem. A dashed card is a runtime you have not added to this app.

- Select a runtime to highlight everything its work can reach and see where a
  chain stops. Work continues past a runtime only if **Passing work on** is
  allowed for the link into it, and only once.
- Select an arrow for its access and projects, **Test connection**, **Change
  Access**, and **Remove**.
- **List** shows the same links. The app uses it when the map does not fit.

**Change Access** keeps the link and its running workers, which finish with the
access they started with. New work uses the new access, and follow-ups to a
worker started under different access are refused. This app must be connected to
both runtimes, and both must support the change. If the source cannot be updated
after the destination, no new work uses the link until you save again.

Both runtimes must be running. Closing the desktop is fine when the runtimes
[keep running](keep-running.md). Removing a desktop connection leaves permissions
between runtimes intact. Choose **Remove** for each direction separately.
When this app is connected to the destination, access ends there first and both
entries are removed. Otherwise the source asks the destination to revoke. If the
destination cannot confirm, the source disables access locally and keeps the
entry under its **Delegation** tab. Remove the link again once this app is
connected to the destination. A runtime stops listening when it has no inbound
entries left.

### Working with several machines

- **Sessions, Inbox, and Usage** cover every machine, and each entry names the
  one it belongs to. The label appears once there is a second machine.
- **Projects** with the same git remote on several machines are one entry in
  the project menu. In a new session, **Run on** chooses the machine, and
  AgentKeeper remembers the choice per project. A session stays on the machine
  it started on.
- **Settings** that belong to a machine (models, command policy, worktrees,
  MCP servers, and others) have a **Settings for** menu. Appearance, language,
  notifications, and voice belong to this computer. One machine or project can
  be muted: see [Notifications](../notifications.md).
- **A disconnected server** keeps showing what was last known, marked as
  disconnected and read-only. Agents there can keep running.
- **Phone access and the MCP endpoint** belong to a machine too. **Sharing &
  access** has the same **Settings for** menu, and a phone or outside agent
  sees only the machine it is connected to.
- **Plugins** are installed on each machine that should run them. When several
  machines have one, its page has a menu to pick the machine. See
  [Plugins](#plugins).

The desktop runs the system `ssh`, so your `~/.ssh/config`, agent, and
`known_hosts` apply. Connect once in a terminal first to accept the host key.

### Adding a project on the server

Projects live on the server. Give a folder that is already there, or the address of a Git
repository to clone. In a terminal on the server:

```sh
ak project add ~/src/api          # without a folder: the current one
ak project add git@github.com:acme/api.git --into ~/src   # clones to ~/src/api
ak project list
ak project remove api             # by name or folder; files and sessions stay
```

Plans and automatic workflows belong to the project, so `remove` deletes them. It asks
first when there are any. A runtime keeps the 20 projects opened last, plus those with
automatic workflows; `add` asks before it pushes one out. Without a terminal, both need
`--yes` in these cases. Every command takes `--profile`.

The runtime clones with its own account's Git login. It cannot answer prompts, so set up
an SSH key or a credential helper there, and connect once to accept the Git host's key:
`ssh -T git@github.com`. A clone that fails leaves no folder behind.

In the desktop app, choose the project button under the message box → **Clone
repository…**, or **Manage projects…** → **Clone repository**. Both work for this computer
and for servers.

When the machine in use is a server, every place that adds or picks a project
folder asks for a path on the server instead of opening the Mac's folder picker:

- **New session** → set **Run on** to the server → the project button under
  the message box (it reads **Choose project** in a new draft) → **New project…**. The prompt names
  the server (`Folder on alice@box`). Click
  through its folders, or enter `~/src/api` or `/home/alice/src/api`, and choose
  **Use folder**. The runtime checks that
  the folder exists and is a folder this account can open, and shows the
  reason if it is not. `~` is the home folder of the account you connected as.
- The same menu has **Manage projects…**, which opens the project list. Choose
  the machine there first. Its
  **Open project on the server** button asks for a path the same way, as do
  **Browse…** for a new project's parent folder and the folder button in
  **Edit project**.
- On pages with a **Working in** menu (Skills, Commands, Roles, and others),
  **New project…** and **Manage projects…** work the same way.

If a connection drops, the desktop reconnects with backoff (0.5 s, doubling
to at most 30 s) for as long as it takes. It retries at once when the computer wakes
from sleep. A connection that stays silent for a minute counts as dropped.
Three failures need you, so the desktop stops and shows a **Retry now** button: the
server refuses your SSH login, its host key is not trusted, or a first
connection finds no `agentkeeperd`. Each server has its own state, so a failure on one
does not affect the others.

**Settings → Connections** shows the step each route stopped at, with ssh's own message:
reach the computer, check its identity, sign in, start the runtime, or open the
connection. Links skip the start step, because the runtime is already listening. Some
failures do not say where they stopped, such as a timeout after ssh connected, and then
only the message is shown. While a backup route is in use, the same place says what is
wrong with the better one.

After reconnecting, the desktop replays every event it missed, so streaming transcripts and
pending approvals pick up where they were.

## Phones, other devices, and MCP clients

The runtime serves these itself, over TLS only. SSH is not involved, so the port
(57372 by default) has to be reachable from the device, for example through a VPN.

```sh
ak up --lan              # once; or --relay LINK
ak pair
# This device will act as alice@box
# scopes: read, control; sessions up to "ask" access
# (QR code and link, valid once, for 5 minutes)
ak devices
ak devices revoke <id>
```

The desktop connected to this server shows the same controls in **Settings →
Sharing & access**. See [Remote access](../remote-access.md) and its [security
design](../security/runtime-access.md).

## Running it as a service

Starting on demand is fine for one person. A service keeps the runtime up
between connections, restarts it after a crash, and can start it at boot.
[`ak up`](#first-run) installs it for you; the commands below do only that.

`ak service restart` restarts the runtime of a user service or LaunchAgent. It asks first if sessions are
open, or needs `--yes` without a terminal. Sessions can be resumed afterwards. Changing how devices connect
needs no restart.

### systemd user service (Linux, no root)

```sh
ak service install                  # default profile
ak service install --profile work
ak service status                   # systemctl --user status for the socket and service
```

This writes `~/.config/systemd/user/agentkeeperd.{service,socket}` (profiles
use `agentkeeperd@<profile>.{service,socket}`) and enables the socket. systemd
owns the socket at `%t/agentkeeper/<profile>.sock` and starts the runtime on
the first connection. The service restarts on failure.

User services stop when you log out. To keep them running without a login
session, and to start them at boot, enable lingering:

```sh
sudo loginctl enable-linger alice
```

`ak service uninstall [--profile P]` stops and removes the units.

### Admin template (Linux, root runs it for other users)

An admin can run a user's runtime from one system unit without logging in as
that user:

```sh
sudo ak admin enable bob            # writes /etc/systemd/system/agentkeeperd@.service
sudo ak admin enable carol --linger # also runs loginctl enable-linger
sudo ak admin list
# bob                  enabled  active
# carol                enabled  active
sudo ak admin disable carol
```

The template runs `agentkeeperd run` with `User=%i`, so each instance runs as
that user and can read only that user's files. It always runs the default
profile. A user who also installs a user service for the same profile gets an
error from the lock, because only one runtime can own a profile. Use one or
the other.

Running `admin` as a normal user exits with code 2.

### launchd (macOS)

```sh
ak service install                  # ~/Library/LaunchAgents/com.agentkeeper.agentkeeperd.plist
ak service install --profile work   # com.agentkeeper.agentkeeperd.work
ak service status
ak service uninstall
```

The LaunchAgent starts at login and restarts the runtime when it exits with
an error. On macOS the runtime uses the same data folder as the desktop app,
so the app and the service never run at the same time for the same account.
The lock enforces this.

### Writing the units yourself

`ak service print --out DIR [--bin PATH]` writes the user units,
the profile templates, the admin template, and the LaunchAgent without
installing anything. The tarball contains a copy in `share/` for an
`/opt/agentkeeper` install.

## Profiles

```sh
ak run --profile work
ak status --profile work
agentkeeperd connect --stdio --profile work   # what the desktop runs
```

A profile name is 1 to 32 characters of lowercase letters, digits, `-`, and
`_`, and starts with a letter or digit. `default` is the profile used when you
pass none. Profiles share nothing: separate database, settings, sessions,
secrets, and socket.

## Status and logs

- `ak status [--profile P] [--json]` exits 0 when running and 3
  when not. The JSON has the service under `service` and how devices reach the runtime
  under `access`, which is null when the runtime is too old to say.
- Started by `connect`: `<data>/runtime/agentkeeperd.log`.
- systemd user service: `journalctl --user -u agentkeeperd` (or
  `agentkeeperd@work`).
- Admin template: `sudo journalctl -u agentkeeperd@bob`.
- launchd: `<data>/runtime/agentkeeperd.log`.

## Harness logins

Each user signs in to their own harnesses, as that user, on the server:

```sh
ssh -t alice@box claude          # then /login
ssh -t alice@box codex login
```

Credentials stay in that user's home folder. Clients never read them.
AgentKeeper's own secrets (API keys you enter in Settings, plugin secrets) go
to the OS keychain when one is available. On a headless server without a
keychain they go to an encrypted file:

- `<data>/runtime/secrets.enc.json`: AES-256-GCM, mode 0600.
- The key, from the first of:
  1. `AGENTKEEPER_SECRETS_KEY_FILE`
  2. `$CREDENTIALS_DIRECTORY/agentkeeper-secrets-key` (systemd
     `LoadCredential=` or `LoadCredentialEncrypted=`)
  3. `<data>/runtime/secrets.key`, generated on first use, mode 0600.

Keeping the key in the data folder protects the secrets from other users but
not from someone who can read your home folder. Use a systemd credential to
keep the key out of it. `AGENTKEEPER_SECRETS_BACKEND=file` or `=keytar`
forces a backend. Secrets are never written in plaintext.

## Plugins

Plugins such as GitHub and Jira run their backend on the server, as the account the
runtime runs under. They see that account's projects and use its `gh` and `jira` logins:

```sh
ssh -t alice@box gh auth login
ssh -t alice@box jira init
```

A server starts with no plugins. Connect the desktop to it, open Settings > Plugins, pick
the server under **Settings for**, and choose **Install on alice@box** beside each plugin
you want there. The page also shows
when the server has an older version than the desktop. Packages, settings, and plugin
data are in `<data>`; plugin credentials are in the secrets store described above.
Plugins that run in the desktop, such as an email reader, need nothing on the server.

Each plugin runs in its own restricted process. For the kernel-enforced part on Linux,
the account must be allowed to create user namespaces (`unshare --user --net true`
succeeds). Without it the runtime log says so and plugins run with the Node restrictions
only. See [Plugin trust and isolation](../plugins/security.md#in-a-runtime).

## Git identity

Commits, pushes, and `gh` calls run as the account the runtime runs under, so
they use that user's `~/.gitconfig`, SSH keys, and `gh auth`. Set them up
once per user:

```sh
git config --global user.name "Alice Example"
git config --global user.email alice@example.com
gh auth login
```

## Upgrade

```sh
sudo agentkeeperd upgrade agentkeeperd-<version>-linux-x64.tar.gz    # install in /opt/agentkeeper
agentkeeperd upgrade agentkeeperd-<version>-linux-x64.tar.gz         # your own per-user install
```

The command replaces the install it runs from, in place, so the service
units, your `PATH`, and the desktop's **agentkeeperd command on the server** keep
working. A per-user folder keeps its old name; `agentkeeperd version` shows what
is in it. The command:

1. Checks the archive: its SHA-256 when a `.sha256` file sits next to it or you
   pass `--sha256 HEX`, its contents, and that it runs on this machine.
2. Starts the new version once on an empty temporary data folder.
3. Lists every running runtime that uses this install and has open sessions, and
   asks before stopping them. Without a terminal it exits with code 5 instead.
   `--yes` skips the question.
4. Stops those runtimes and their systemd sockets. Until the files are replaced,
   `connect`, `start`, and `run` refuse to start a runtime from this install.
   A connected desktop shows **Reconnecting** and keeps trying.
5. Copies each stopped runtime's database, swaps the install folder, and starts
   what was running before.
6. If a runtime does not come back within a minute, it puts the old install and
   the database copies back, starts the old version, and exits with code 1.

If one account's database cannot be put back, for example because the disk is full,
the other accounts still get theirs. The error names the account and the folder with
its backup, `runtime/upgrade-backup-<time>` in its data folder, and the upgrade leaves
that runtime stopped. Until you restore it, a client that connects can start the old
version on the newer database, which it refuses to open if the format changed. To
restore it, stop the runtime, delete `agentkeeper.db`, `agentkeeper.db-wal`, and
`agentkeeper.db-shm` from the data folder, and copy the files from the backup there.

Interrupted sessions are kept and can be resumed. With `sudo`, the upgrade covers
every account that uses the install. Root is needed when an administrator
manages the runtime (`admin enable`). Installing an older version needs `--yes`.
On macOS, run it as the account that owns the runtime.

**From a version without `upgrade`:** unpack the new tarball to a temporary folder
and point its command at the old install:

```sh
mkdir /tmp/akd && tar -xzf agentkeeperd-<version>-linux-x64.tar.gz -C /tmp/akd --strip-components=1
sudo /tmp/akd/bin/agentkeeperd upgrade --root /opt/agentkeeper agentkeeperd-<version>-linux-x64.tar.gz
```

If you replaced files by hand, `ak status` warns when the running
process is older than the installed files. Restart it with
`ak stop && ak start`.

### When the app is newer than the server

The runtime tells the desktop its version and the methods it serves. When it
lacks some, or is too old to say, the desktop shows **This runtime is older than
the app. Upgrade it.** in Settings and on connect. Everything the runtime does
support keeps working, and the rest reports that the runtime needs an upgrade.
If the two speak different protocol versions, the desktop does not connect and
says which side to update.

## Uninstall

```sh
ak service uninstall [--profile P]   # each profile with a service
sudo ak admin disable <user>         # each admin-template user
ak stop [--profile P]
readlink /usr/local/bin/ak                   # only if this shows /opt/agentkeeper/bin/ak: sudo rm /usr/local/bin/ak
sudo rm -rf /opt/agentkeeper /usr/local/bin/agentkeeperd   # or ~/.agentkeeper/runtime
rm -rf ~/.local/share/agentkeeper              # deletes sessions, settings, and secrets
```

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Desktop: "agentkeeperd: command not found" or exit 127 | Not on the `PATH` that `ssh host cmd` sees. Set **agentkeeperd command on the server** to the full path, or fix the non-interactive `PATH`. Check with `ssh alice@box 'command -v agentkeeperd'`. |
| Desktop: "Permission denied (publickey)" or "Host key verification failed" | ssh runs in BatchMode. Load your key into the agent, and connect once in a terminal to accept the host key. |
| "This runtime is older than the app" | Run `agentkeeperd upgrade` on the server. See [Upgrade](#upgrade). |
| "agentkeeperd is being upgraded" | Someone is replacing this install. Clients reconnect on their own when it finishes. |
| "protocol mismatch" with two versions | Upgrade the server or the desktop so both match. `agentkeeperd version` prints the server's protocol. |
| `run` exits 3 "Another AgentKeeper runtime (pid N) already owns this data folder" | A runtime already owns that profile: the user service, the admin template, or one started by `connect`. `ak status` shows its pid. |
| `status` shows a socket in `/run/user/...`, or in `~/.local/share/...` | Both are normal. systemd owns the first for a user service. A runtime started any other way uses its data folder, because systemd deletes `/run/user/<uid>` after logout. |
| Status says running but the desktop shows "runtime identity" errors | Another process answers on the socket, or the token changed. `ak stop`, then reconnect. |
| Secrets use the encrypted file even though a keychain exists | keytar could not reach the Secret Service (no D-Bus session over SSH). That is expected on servers. Set `AGENTKEEPER_SECRETS_BACKEND=keytar` only if a session bus is available. |
| Nothing in the log after a crash | Look in the journal for systemd services, since stderr goes there. |
| The first turn of a Claude session works, the second fails with "No conversation found with session ID" | Claude Code could not write its transcript because `~/.claude/projects` is mode `drw-------`. Runtimes built before this fix set a 0177 umask at startup, and Claude inherited it. Check with `stat -c '%A %n' ~/.claude/projects ~/.claude/plugins`, then fix it with `chmod 700 ~/.claude/projects ~/.claude/plugins`. A fixed runtime repairs these folders when it starts and logs `repaired …`, and `ak status` prints a warning while any are broken. Sessions that failed this way cannot be resumed. Start a new one. |
| "This connection reaches the same runtime as …" | Two saved servers lead to the same account and profile, for example through two host aliases. Remove one, or give one of them another profile. |
