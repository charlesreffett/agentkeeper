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
- `runtime.status` reports `desktop.keepRunning` and `work`. It and
  `runtime.shutdown` work before `runtime.hello`, so an app that speaks another
  protocol can still ask and stop the runtime cleanly.
- `RuntimeSupervisor` (`main/runtime-process.ts`) attaches, replaces, and stops.
  It stores the last applied event in `<data folder>/runtime/desktop-cursor.json`.
- Per-session totals are kept by the desktop window. While no desktop is
  connected, the runtime counts finished turns itself (`main/stats.ts`).

Test it with `node scripts/keep-running-e2e.cjs` from `apps/desktop` after a build.
