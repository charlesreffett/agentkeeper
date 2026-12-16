# Session details popover

Status: built, 2026-12-16. Built before [right-rail.md](right-rail.md), so
the rail does not need rules for sharing space with `ContextPanel`.

Replace `ContextPanel`, the column beside the chat, with a popover in the session
header. It takes no layout space and its open state is never saved.

## Decisions

- **Name:** "Details". The header already has "Session context", which opens the
  harness context dialog.
- **Open:** click, or Cmd+I / Ctrl+I. Not on hover, because it holds buttons and
  links. Not offered on drafts.
- **Close:** Escape, click outside, the close button, switching sessions, or
  following a link inside it.
- **Agents move out.** Choosing which agent's chat to view is navigation, so it
  becomes an agent switcher in the header, shown only for sessions with more than
  one agent. Its button shows every agent's status.
- **Attention dot:** shown on the Details button when a plan stopped partway or a
  team agent failed and can be reconnected. Both actions are at the top of the
  popover. Every failed agent is listed, not only the selected one.
- **Changed files are links.** They open the diff at that file.
- **Removed:** reply language (already in the composer), and the Sprint row
  (always empty).

## Data

| Query | Runs |
| --- | --- |
| Linked plan | Always, because the attention dot depends on it |
| Changed files, work item, progress | Only while the popover is open |

The file list counts committed changes since the branch left the default branch,
or uncommitted changes when there is no remote. The diff pane therefore looks for
a clicked file in the branch diff first, then in uncommitted changes.

## Not included

Any change to the right panel's tabs or sizing, and a dot for blocked progress
reports.
