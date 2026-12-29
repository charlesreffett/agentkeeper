# Keeping agents running when the app is closed

Settings → General → **Keep agents running when AgentKeeper is closed**. Off by
default. It applies to the runtime on this computer; servers always keep
running.

## What it does

| | Off | On |
| --- | --- | --- |
| Quit | Stops the runtime and waits for its shutdown | Disconnects; the runtime goes on |
| The app crashes or is killed | The runtime stops itself | The runtime goes on |
| Next launch | Starts a runtime | Attaches to the running one and replays missed events |

Changing the setting applies to the running runtime at once, without a restart.

While the app is closed, sessions, workflows and their
[schedules](../workflows.md#automatic-runs), project actions, and the phone and
MCP servers continue. Things that need the app do not hang:

- In-app browser tools are not offered to new turns, and a call that was under
  way when the app quit fails.
- Work items from plugins that run on the desktop answer "Provider not
  available".
- Approvals wait. Answer them from a phone or after opening the app.
- Cleanup notifications are shown at the next launch. A finished session does
  not notify afterwards.

With the setting off, schedules on this computer fire only while the app is open.
The first one you turn on brings an offer to turn this setting on. It is made once
(`keepRunningOffered`).

The runtime does not survive a logout or a restart of the computer, and nothing
starts it again if it crashes while the app is closed. AgentKeeper installs no
login item. For an always-on runtime, use a [server](running-a-server.md).

## Keeping the computer awake

Settings → General → **Keep this computer awake while agents work**. Off by
default. While work runs, the runtime on this computer blocks sleep from
inactivity, and it does so with the app closed too, if agents keep running then.
The block ends about 20 seconds after the last work, so that back-to-back turns do
not toggle it, and at once when you turn the setting off or the runtime ends.

| Keeps the computer awake | Does not |
| --- | --- |
| A running turn, including one that reconnects | A session that waits for your approval, also when it has background tasks |
| A background task the agent waits for (10 minutes at most after its turn) | A session that waits for a usage limit to reset |
| A project action that finishes, such as setup or check | A dev server started as a project action |
| A workflow run that does something | A workflow run that waits at a gate or for a time |
| Creating, suspending, or destroying an environment | An open terminal, including a session resumed in one |

The left column ends by itself. Anything on the right can go on for days, and
AgentKeeper cannot tell whether a program in a terminal is busy.

What it does not do:

- The display can still turn off, and the computer can lock.
- Closing a laptop's lid, choosing Sleep, or an empty battery can still put the
  computer to sleep.
- It does not wake a sleeping computer. [Schedules](../workflows.md#automatic-runs)
  that come due during sleep follow their catch-up rule afterwards.
- It covers only the runtime this app started on this computer. Servers and
  disposable environments are never kept awake, and work in them does not keep this
  computer awake.

The runtime starts a helper program for as long as it needs the block. The helper
ends by itself if the runtime crashes.

| System | Helper |
| --- | --- |
| macOS | `caffeinate -i -w <runtime pid>` |
| Linux | `systemd-inhibit --what=idle`. A desktop environment with its own inactivity timer may ignore it |
| Windows | Windows PowerShell calling `SetThreadExecutionState`. On battery, a computer with Modern Standby may still sleep |

If the helper is missing or fails, agents go on working, the runtime log says so
once, and the setting shows that it is not available. The runtime tries again
after a minute if there is work.

## Stopping it

- **Quit and stop agents** in the same settings section, or **Quit and Stop
  Agents** in the application menu (File menu on Windows). Both are shown while
  the setting is on.
- Or turn the setting off, then quit.

The settings section shows what quitting will do, when the runtime started, and
its process id. While the app is closed, the runtime writes its output to
`<data folder>/runtime/agentkeeperd.log`.

## After an update

Installing an update from the app stops the runtime. The app asks first when
agents are working. A runtime can still be left from another version, for
example when the app was replaced by hand. At launch:

| The running runtime | What happens |
| --- | --- |
| Has nothing running | It is replaced, without a question |
| Works, and has every feature this version needs | It is used; the next launch that finds it idle replaces it |
| Works, but lacks features | The app asks: keep using it, or stop it and restart |
| Works, but speaks another protocol | The app asks: quit, or stop it and restart |
| Does not answer for 20 seconds | The app asks: keep waiting, stop it, or quit |

Work means sessions that are working or waiting for an answer, project actions,
workflow runs, environment operations, and open terminals. In development the
version never changes, so a runtime older than the built files counts as another
version.

A runtime that no desktop started, such as `agentkeeperd run` or a LaunchAgent,
is attached to but never stopped or replaced by the app.

## How it works

- `runtime.lifetime { keepRunning, pid }` tells the runtime what the setting
  says, on every connection and every change. `DesktopLease`
  (`apps/desktop/runtime/src/desktop-lease.ts`) decides when to stop: when stdin closes
  for the desktop that started it, or when the connection closes and the process
  is gone for one that attached later.
- The same message carries `keepAwake`. `KeepAwake` (`main/runtime/keep-awake.ts`)
  checks `isWorking()` (`main/runtime/work.ts`) every two seconds while the setting
  is on, and owns the helper. When the helper fails or recovers, the runtime sends
  `client.lifetimeChanged` and the app asks again.
- `runtime.status` reports `desktop.keepRunning` and `work`. It and
  `runtime.shutdown` work before `runtime.hello`, so an app that speaks another
  protocol can still ask and stop the runtime cleanly.
- `RuntimeSupervisor` (`main/runtime-process.ts`) attaches, replaces, and stops.
  It stores the last applied event in `<data folder>/runtime/desktop-cursor.json`.
- Per-session totals are kept by the desktop window. While no desktop is
  connected, the runtime counts finished turns itself (`main/stats.ts`).

Test it with `node scripts/keep-running-e2e.cjs` and, on macOS,
`node scripts/keep-awake-e2e.cjs` from `apps/desktop` after a build.
