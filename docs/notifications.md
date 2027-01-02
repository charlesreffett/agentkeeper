# Notifications

A session alerts you when it stops. **Settings → General → Notifications**
chooses between a desktop notification, a sound, both, or a toast in the app.

## Reasons

The title says why; the text is the session's name, and its machine once there
is more than one.

| Reason | Title | When |
| --- | --- | --- |
| `finished` | Session finished | A running session became idle or completed |
| `failed` | Session failed | It stopped with an error |
| `limit` | Usage limit reached | The error is a plan limit, and the session is on hold |
| `question` | Question for you | The agent asked with a question tool and waits, or its turn ended without an answer from you |
| `approval` | Approval needed | An approval is waiting |

**Only notify when attention is needed** drops `finished` and keeps the rest.
The names live in `apps/desktop/src/shared/notifications.ts`, for every client
that sends alerts.

One event reaches the window as several messages in no fixed order, so
`renderer/src/lib/sessionAlerts.ts` waits 300 ms and then picks one reason. That
also drops an alert when the session has already gone on or the approval was
answered. Pending approvals
come from the runtime's approval list, not from the status. Agents of an agency
that wait for each other do not alert.

### Questions

`shared/question-tools.ts` lists the tool names. Harnesses differ in what happens
after the call:

| Harness | After the call | Alert |
| --- | --- | --- |
| OpenCode `question` | The turn waits | When asked. AgentKeeper cannot answer it yet: stop the turn and write instead |
| Claude Code `AskUserQuestion`, in modes that ask | The turn waits for an approval | When asked, as `question` instead of `approval` |
| Claude Code `AskUserQuestion`, full access | Not offered; a call fails at once | At the end of the turn |
| Codex `request_user_input_async` | Returns at once and the agent goes on | At the end of the turn |
| Codex `request_user_input` | Fails at once in Codex's default mode | At the end of the turn, with `codex exec` only |

A tool that returns at once causes no alert while the agent goes on. If the turn
ends and you have not written since, the alert is `question` instead of
`finished`. Each question alerts once. Questions of subagents and replayed
history do not count.

While a turn waits, the session is under *Needs you* in the Inbox, and its status
stays `running` so that it can be stopped.

Not covered: a question written as plain text ends as `finished`. Cursor and Grok
ask through their own protocol requests, which AgentKeeper does not answer; they
alert only if the harness also reports a tool call with one of the known names. What
Copilot does after `ask_user` has not been tested.

Waiting workflow steps and pull request feedback appear in the Inbox but do not
alert.

## Badge

The Dock or taskbar icon shows the number on the **Inbox** button: sessions under
*Needs you* plus waiting workflow steps. It clears when the window closes or
reloads. **Show Inbox count on the app icon** turns it off.

- macOS shows it only when AgentKeeper may send notifications.
- Linux needs a desktop that supports launcher counts (Unity's launcher API).
- Windows has no numbers on taskbar icons, so it shows a red dot. Screen readers
  get the count.

## Muting

- **A project:** its menu in the sessions sidebar.
- **A runtime:** select it under **Settings → Connections**, then use the bell on its **Connection** tab.

A muted session sends no desktop notification, sound, or toast. It still appears
in the Inbox and still counts in the badge, which always equals the Inbox. The
same path on two machines is two projects, each with its own mute. Everything
muted is listed, and can be unmuted, under **Settings → General →
Notifications**. Moving a project to another folder ends its mute.

After building, run `node scripts/inbox-e2e.cjs` from `apps/desktop` to exercise
this against the real app.
