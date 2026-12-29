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
| `question` | Question for you | The agent called an ask-user tool, or is blocked with no approval pending |
| `approval` | Approval needed | An approval is waiting |

**Only notify when attention is needed** drops `finished` and keeps the rest.
The names live in `apps/desktop/src/shared/notifications.ts`, for every client
that sends alerts.

One event reaches the window as several messages in no fixed order, so
`renderer/src/lib/sessionAlerts.ts` waits 300 ms and then picks one reason. That
also merges a question with the blocked status after it, and drops an alert when
the session has already gone on or the approval was answered. Pending approvals
come from the runtime's approval list, not from the status. Agents of an agency
that wait for each other do not alert.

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
- **A machine:** the bell next to it under **Settings → General → Machines**.

A muted session sends no desktop notification, sound, or toast. It still appears
in the Inbox and still counts in the badge, which always equals the Inbox. The
same path on two machines is two projects, each with its own mute. Everything
muted is listed, and can be unmuted, under **Settings → General →
Notifications**. Moving a project to another folder ends its mute.

After building, run `node scripts/inbox-e2e.cjs` from `apps/desktop` to exercise
this against the real app.
