# Disposable environments

An environment is a machine that your project's recipe creates, and that
AgentKeeper connects to over SSH like any other server. You bring the
infrastructure: a local Docker container, a cloud VM, or anything with an SSH
server. AgentKeeper runs your commands and tracks the result. It does not host
anything or pay for anything, and it never talks to a provider itself.

Background: [running-a-server.md](running-a-server.md) and
[project actions](../project-actions.md).

## Try it with Docker

The reference recipe in [`environment-recipes/docker`](environment-recipes/docker)
makes one container per environment, reachable from this computer only.

```sh
mkdir -p .agentkeeper/environments
cp -R <agentkeeper>/docs/runtime/environment-recipes/docker .agentkeeper/environments/docker
```

1. Copy the `environments` section of that folder's `project.json` into your
   `.agentkeeper/project.json`.
2. In **Settings → Connections**, open the runtime’s row, then **Environments**.
   Choose the project, then **Review commands**. Nothing runs before you trust the commands.
3. Choose **Create**. When the environment is **Ready**, choose **Connect**.
4. Sign in to your harness there (see [Harness logins](running-a-server.md#harness-logins)).

If the image has no `agentkeeperd`, AgentKeeper installs it from the server
package. See [The server package](#the-server-package).

## Recipes

Recipes live in the `environments` section of `.agentkeeper/project.json`, next
to `actions` (which is required, but may be `{}`). An entry in
`project.local.json` replaces the shared recipe with the same id.

```json
{
  "actions": {},
  "environments": {
    "vm": {
      "label": "Cloud VM",
      "create": { "run": "scripts/env.sh create", "timeoutSec": 900 },
      "status": "scripts/env.sh status",
      "suspend": "scripts/env.sh suspend",
      "resume": "scripts/env.sh resume",
      "destroy": "scripts/env.sh destroy",
      "list": "scripts/env.sh list",
      "env": { "REGION": "eu" },
      "idleSuspendMinutes": 60
    }
  }
}
```

| Field | Meaning | Default timeout |
| --- | --- | --- |
| `create` | Required. Makes the machine and writes its SSH destination. | 15 min |
| `status` | Required. Writes the provider's current state. | 60 s |
| `destroy` | Required. Deletes the machine. Must succeed when it is already gone. | 10 min |
| `suspend`, `resume` | Optional, but only together. | 5 min |
| `list` | Optional. Lists this AgentKeeper's machines, to find leftovers. | 60 s |
| `env` | Extra variables. Names starting with `AGENTKEEPER_` are reserved. | |
| `idleSuspendMinutes` | Optional, 5 to 10080. Off when absent. | |

A command is a string, or `{ run, windows, macos, linux, timeoutSec }` like an
action. It runs in the project checkout, on the machine whose runtime holds the
project, with the same shell as project actions.

### What a command receives

Values arrive as environment variables. AgentKeeper never builds them into the
command line, so quote them in your script as usual.

| Variable | Value |
| --- | --- |
| `AGENTKEEPER_ENV_ID` | `ak-` and 12 hex digits. Known before `create` runs: use it as the machine's name or label, so `status` finds it even if `create` was cut off. |
| `AGENTKEEPER_ENV_NAME` | The name the user typed. Any text. |
| `AGENTKEEPER_ENV_OWNER` | Identifies this AgentKeeper. Label machines with it, and filter by it in `list`. |
| `AGENTKEEPER_ENV_OUTPUT` | File to write the JSON result to. Stdout and stderr are only shown as output. |
| `AGENTKEEPER_ENV_STATE_DIR` | Private folder for the recipe's own files. Deleted when the environment is removed from the list. |
| `AGENTKEEPER_ENV_AUTHORIZED_KEYS_FILE` | `create` only. Public keys to authorize for the login user. |
| `AGENTKEEPER_ENV_RESOURCE` | The `resource` that `create` returned, or empty. |
| `AGENTKEEPER_ENV_RECIPE`, `AGENTKEEPER_PROJECT_PATH` | The recipe id and the project checkout. |

`list` gets only the owner, recipe, project path, output file, and `env`.

### What a command returns

`create`:

```json
{
  "ssh": {
    "host": "203.0.113.7",
    "port": 22,
    "user": "dev",
    "hostKey": "ssh-ed25519 AAAA..."
  },
  "resource": "provider-id",
  "workspaces": ["/workspace"]
}
```

- `ssh.hostKey` is required: one public host key line. Get it over a channel
  you trust, such as the provider's API or a key you generated and injected.
  `ssh-keyscan` would trust whoever answers first.
- `ssh.port` defaults to 22.
- `ssh.profile` and `ssh.command` (optional) choose an agentkeeperd profile and
  the path of `agentkeeperd`.
- `ssh.identity` (optional) is `agentkeeper` (default), which logs in with the
  key from `AGENTKEEPER_ENV_AUTHORIZED_KEYS_FILE`, or `user`, which uses your
  own SSH keys and agent.
- `workspaces` (optional) are folders outside the home folder to search for
  unsaved work before destroying.

`status`: `{"state": "pending" | "running" | "suspended" | "destroyed"}`. A
missing machine is `destroyed`. When the provider cannot be asked, exit with an
error instead: AgentKeeper believes this answer.

`resume` may write `{"ssh": {...}}`, and `status` may include `ssh`, for
providers that give a machine a new address. The host key must stay the same.

`list`: `{"environments": [{"id": "ak-..."}]}`.

Unknown fields, and values that could be read as an SSH option or shell syntax,
are rejected.

## Trust

Recipes use the project trust review. Any change to a command, its `env`,
timeout, or idle setting needs a new review, and this includes `destroy`. The
review covers the command text, not the contents of a script it calls, as with
project actions.

An environment uses the project's current recipe, so you can fix a broken
`destroy` command. If the recipe is gone from the project, AgentKeeper uses the
commands the environment last ran with, if they are still trusted.

## Lifecycle

| State | Meaning |
| --- | --- |
| Creating | `create` is running, or AgentKeeper is waiting for SSH and installing `agentkeeperd`. |
| Ready | The machine runs and `agentkeeperd` answered. |
| Suspended | The status command said so. |
| Needs attention | Something failed, and a machine may still exist. |
| Destroyed | The status command said the machine is gone. |

- **Failure, timeout, or cancel.** The command and everything it started are
  stopped, then `status` shows what is left. AgentKeeper never destroys a
  machine by itself.
- **A crash or quit in the middle.** On the next start, AgentKeeper stops the
  leftover command, reads the result if `create` had finished, and runs
  `status`.
- **Destroy.** AgentKeeper first searches the environment for Git repositories
  with uncommitted files, unpushed commits, and stashes, and shows them. If the
  findings change before you confirm, it asks again. After the command it runs
  `status`, and reports **Destroyed** only if the machine is gone. Destroying
  twice is harmless. A suspended or unreachable environment cannot be searched,
  and the dialog says so. Files outside Git are never checked.
- **Leftovers.** **Find leftovers** runs `list` and adds machines that have no
  record here, so you can destroy them.
- **Idle suspend.** Off unless the recipe sets `idleSuspendMinutes`. See
  [Idle suspend](#idle-suspend).

State is in `<data>/environments/state.json`, written atomically with a
revision number. If that file is damaged, AgentKeeper refuses to change it.
Restore it, or move it away and use **Find leftovers**. Keep the `owner` file
next to it: machines are labelled with that id.

Of the devices paired with this runtime, only those with the `admin` scope can
see environments or suspend, resume, and destroy them. Destroy needs the
confirmation from the preview there too. Creating one is left to the desktop
and the CLI.

## Idle suspend

With `idleSuspendMinutes`, an environment is suspended after that long without
use. The runtime inside the environment keeps track, and the machine that
manages the environment asks it once a minute.

Never idle while:

- an agent works, waits for an approval or an answer, waits for a background
  task, or continues by itself once a usage limit resets
- a session is open in a harness terminal, which may be waiting for you without
  printing anything
- a project action of the `task` kind or a workflow runs

Otherwise the time starts over with:

- output or input in a terminal, and output of a project action
- data through a forwarded port, including a browser tab that polls its server
- something you ask for, such as a message, a commit, or a file search
- reading, scrolling, or typing in one of its sessions on the desktop
- connecting, **Check status**, and **Resume**

These do not count: an open connection from a desktop or a phone, heartbeats,
lists that refresh by themselves, reading on a phone, and a dev server that
nobody uses. Work done in your own SSH login is not seen either, so turn idle
suspend off if you work that way.

A workflow schedule neither keeps an environment awake nor resumes it: runs that
fall into a suspend are missed, or made up once with `catchUp: runOnce`.

If AgentKeeper cannot tell, for example because `agentkeeperd` there is too old
to say, it does not suspend. After a suspend that failed, it waits the whole time
again.

## Connecting

**Connect** adds the environment to **Settings → Connections**, beside this
computer and your servers. Nothing else is disconnected.

- Suspending turns the connection off, and the machine shows as **Suspended**.
  Its sessions stay listed with their last known state. Nothing resumes or dials
  it until you open it: choose **Connect** under **Environments**, **Resume** in
  one of its sessions, or turn it on under **Machines**. That uses the same
  entry, with the environment's current address.
- **Resume** under **Environments** only starts the machine. Choose **Connect**
  to use it.
- If a suspend or destroy fails and the machine is still up, the connection comes
  back by itself. If the provider cannot say whether it is up, the connection
  stays off.
- Destroying removes the connection.
- You can rename the entry. Its address and host key come from the environment.
- Browser sign-ins belong to the environment, not to its address, so another
  machine that gets the address later never receives them.

Environments are managed by the machine that has the project. With several
machines connected, open its row under **Settings → Connections**, then **Environments**.

When a machine stops without AgentKeeper being asked to stop it, its connection
is redialed for 10 to 20 minutes. After that the window says the environment may
be suspended or destroyed and waits for **Retry now**, which also picks up a new
address.

SSH trusts only the host key from `create`. It is pinned in
`<data>/environments/<id>/known_hosts`; your `~/.ssh/known_hosts` is neither
read nor changed. Agent and X11 forwarding are off. The rest of your
`~/.ssh/config` applies, so a `ProxyCommand` works.

### The server package

AgentKeeper uses the `agentkeeperd` it finds in the environment if it speaks
the same protocol. Otherwise it copies
`agentkeeperd-<version>-<platform>-<arch>.tar.gz` over SSH and installs it in
`~/.agentkeeper/runtime/<version>`. It looks for the file in:

1. the folder in `AGENTKEEPER_RUNTIME_PACKAGES`
2. `<data>/runtime-packages`
3. `dist/runtime` of the checkout, in a development build

Desktop releases after 0.10.0 include it for Linux x64 and arm64; use the one that
matches your desktop version. For an unreleased build, run
`node scripts/runtime/package-server.mjs --arch x64` (or `arm64`). The app does
not include or download it yet. An image that already
contains `agentkeeperd` starts faster and does not need the file.

## Command line

These commands talk to the running runtime of the profile:

```sh
agentkeeperd env list [--json]
agentkeeperd env create docker --project ~/src/app --name review
agentkeeperd env check|suspend|resume|forget <id>
agentkeeperd env connect <id> [--json]       # prints the destination; the desktop opens it
agentkeeperd env destroy <id>                # shows unsaved work, destroys nothing, exits 2
agentkeeperd env destroy <id> --yes
agentkeeperd env orphans docker --project ~/src/app
```

`env create` authorizes only that runtime's key. Create from the desktop if you
want to connect from a desktop with a different data folder.

## Other providers (untested sketches)

**None of these were run.** They show where the pieces go. Check each command
against the provider's documentation, and expect charges from the provider.

A pattern that works wherever you control first boot: generate the host key
yourself, so its public half is known before the machine exists.

```sh
key="$AGENTKEEPER_ENV_STATE_DIR/host_key"
[ -f "$key" ] || ssh-keygen -q -t ed25519 -N '' -f "$key"
# Install "$key" as /etc/ssh/ssh_host_ed25519_key on first boot, and return:
hostKey=$(cut -d' ' -f1,2 "$key.pub")
```

**Cloud VM with cloud-init (untested).** Pass the key as `ssh_keys:
ed25519_private / ed25519_public` in the user data, and the contents of
`AGENTKEEPER_ENV_AUTHORIZED_KEYS_FILE` as `ssh_authorized_keys`. Name the VM
`$AGENTKEEPER_ENV_ID` and label it with the owner. Map the provider's stopped
state to `suspended`. Many providers still charge for a stopped VM.

**Fly Machines (untested).** Use an image with sshd, like the Docker recipe's.

```sh
fly machine run "$IMAGE" --app "$FLY_APP" --name "$AGENTKEEPER_ENV_ID" \
  --metadata "agentkeeper_owner=$AGENTKEEPER_ENV_OWNER" --port 2222:22/tcp   # create
fly machine list --app "$FLY_APP" --json                                     # status and list
fly machine stop|start|destroy <machine id> --app "$FLY_APP"                 # suspend, resume, destroy
```

Return the machine id as `resource`. A machine's root filesystem may be reset
when it stops, so put the home folder on a volume, or leave out `suspend` and
`resume`.

**Modal and other sandboxes (untested).** Start the sandbox from a small script
that uses the provider's SDK, run sshd in it, and expose port 22 through the
provider's TCP tunnel. Return the tunnel's host and port. If a sandbox cannot be
stopped and started with its files intact, leave out `suspend` and `resume`.
Sandboxes with a maximum lifetime disappear by themselves; `status` then
reports `destroyed`, and unpushed work is gone.

## Testing

```sh
node scripts/runtime/package-server.mjs --arch arm64   # x64 on Intel
pnpm build
cd apps/desktop && node scripts/environments-e2e.cjs [--shots=/tmp/shots]
```

This needs Docker. It drives the real desktop through trust, create, connect, a
stub session, suspend, resume, idle suspend, a failed suspend, a changed host key, a crash during create, a lost
record, the CLI, and destroy, then removes its containers and image. Expected:
`14 checks passed`.
