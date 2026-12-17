# Right rail

Status: phases 1 to 5 built, 2026-12-16. Product ideas beyond the baseline are still to be
added (see "Open").

Turn the app panel (`RightPanel`: Files, Git, Diff, Browser) into a session-scoped rail
of tabs.

The session context column (`ContextPanel`) is gone. It became the Details popover,
which takes no layout space; see
[session-details-popover.md](session-details-popover.md). "Today" below describes
the app before that change and before the in-app browser
([browser.md](../browser.md)), which added the Browser tab.

## Today

| Piece | Where | Width | State |
| --- | --- | --- | --- |
| `RightPanel` (Files, Git, Diff) | `AppLayout`, every non-settings route | 288px, or `clamp(22rem, 35vw, 900px)` for Diff | Global, in memory |
| `ContextPanel` (session, work item, plan, progress, branch, files changed) | `LiveSessionView` | 250px, or a 28px strip | Collapsed flag in `localStorage` |
| `TerminalPanel` | `AppLayout`, bottom | Resizable height | Global tabs, in memory |

Problems:

1. The header button is labeled "toggle context panel" but toggles `RightPanel`.
2. `activeTab` and `diffSource` are global. A turn diff selected in one session
   is still selected after switching to another worktree.
3. The panel cannot be resized and does not react to a narrow window. With
   `ContextPanel` also open, the two take 538px from the chat. Opening Diff hides
   `ContextPanel` to make room (`diffOpen` in `LiveSessionView`).
4. Files in the tree do not open. There is no IPC to read a file.
5. New terminals start in `projectPath`, not the session's `worktreePath`
   (`TerminalInstance.vue`), while the panel uses the worktree.
6. The SDK accepts `session.detail.tabs` contributions, but nothing renders them.

## How others do it

The Claude and Codex desktop apps are closed source, so their behavior below
comes from official docs. The code references are to their open-source terminal
clients.

### Claude

- Desktop has two layers: a **session details** rail of cards (environment,
  changes and PR, running work, context usage), and **panes** for diff, browser,
  terminal, file, plan, tasks, and subagent.
- Cards are entry points: the `+12 -1` count opens the diff.
- The details rail shows only while the chat is wide enough.
- Panes can be dragged, resized, popped out to a window, and some minimized.
- The terminal client's diff pane (`mods/diff`) has an explicit auto-open policy:
  - Open on the first successful edit by the main agent, not by a subagent or a
    shell command.
  - Need 144 columns, or 110 if the user kept it open before.
  - Never reopen for a user who closed it, and never open onto an empty state.

### Codex

- Desktop has workspace tabs (review, files, browser) beside the chat, a bottom
  panel, and a shortcut that cycles full, split, and hidden layouts.
- In the terminal client, each parent conversation owns one sidebar
  (`tui/src/app/sidebar.rs`). Hiding it keeps its content.
- Content is a small union: `Chooser | Chat(id) | Document(id) | Subagents`.
  The chooser is the home screen.
- Following a link records where it came from, so closing the tab returns there
  (`sidebar_visibility.rs`).
- Documents the model asks to show are queued. They wait while the window is
  narrow, the source conversation is hidden, or the sidebar has focus
  (`sidebar_model_documents.rs`).
- Width is stored as a percentage, with a minimum for each side (`side_pane.rs`).

### T3 Code (local checkout, same problem in an open-source GUI)

- State is keyed by thread: `{ isOpen, activeSurfaceId, surfaces[] }`.
- Surfaces are a discriminated union with stable ids (`diff`, `file:<path>`,
  `terminal:<id>`), so opening the same thing twice focuses the existing tab.
- `openProactive` is refused if the user has acted since the request began.

### What to take

| Pattern | Source |
| --- | --- |
| One rail per session, kept when hidden | Codex, T3 Code |
| Typed surfaces with stable ids | Codex, T3 Code |
| Minimum chat width | All three |
| Auto-open that yields to the user | All three |

## Baseline design

The rail is a set of tabs. Files, Git, Diff, and Browser are always available; file,
agent, and plugin tabs open on demand and can be closed.

```ts
type RailSurface =
  | { id: 'files'; kind: 'files' }
  | { id: 'git'; kind: 'git' }
  | { id: 'diff'; kind: 'diff'; source: DiffSource; file?: string }
  | { id: `file:${string}`; kind: 'file'; path: string; line?: number }
  | { id: `agent:${string}`; kind: 'agent'; agentLocalId: string }
  | { id: 'browser'; kind: 'browser' }
  | { id: `plugin:${string}`; kind: 'plugin'; pluginId: string; viewId: string }

interface SessionRailState {
  open: boolean
  activeId: RailSurface['id']
  surfaces: RailSurface[]
  layout: 'split' | 'focus'
}
```

- The store is keyed by root session id and persisted. Deleting a session removes
  its entry. Width is one app-wide preference, stored as a percentage.
- The rail shows only on session routes.
- The rail is resizable by dragging its edge. The chat keeps a minimum width.
  Below it, the rail becomes an overlay sheet.
- Other panels open rail tabs only through the store (`openDiff`, `openFile`,
  `openAgent`), so the Details popover can link in without depending on the rail's
  components.
- Links open by type. File paths open a file tab and changed files open the diff at
  that file. Web links already follow the rules in Settings > Links & browser.
- Browser pages keep their own tab strip inside the Browser tab.
- The terminal stays in the bottom panel.

### Focus layout

A toggle makes the rail the main view and floats the session chat over it, for
work where the content matters most: smoke testing in the browser, reading a
diff. Toggling again restores the split and the previous rail width.

| Floating chat | Behavior |
| --- | --- |
| Start | Bottom right, narrow fixed width |
| Height | Drag the free edge to resize, up to the full container height |
| Collapse | Shrinks to a small bar; clicking the bar expands it to its last height |
| Move | Drag the header. Left or right at any height; top or bottom only when shorter than the container |
| Snap | Past a distance threshold it animates quickly to the new position; below it, it springs back |

- Same chat component, repositioned rather than remounted, so the draft, scroll
  position, and streaming continue.
- A few pixels of movement separate a click on the bar from a drag.
- The collapsed bar shows session title and status, and stands out when the agent
  needs approval or has a question. It never expands by itself.
- The Details popover opens from the floating chat's header.
- The header menu offers the same moves for keyboard users. With reduced motion,
  snapping is instant.
- The layout is remembered per session. Corner and height are app-wide.

## Phases

Each phase is one PR and works without the next.

### 1. Session-scoped, resizable rail (built)

- `lib/sessionRail.ts` and `stores/rightPanel.ts` hold each session's open state, tab,
  and diff source, saved in `localStorage` for the 200 most recently changed sessions.
- The rail is mounted by `SessionsWorkspace`, so only session routes have one.
- One width for all sessions and tabs. The chat keeps 22rem and the rail 18rem. Where both
  don't fit, the rail lies over the chat, and Escape or a click outside closes it.
- `BrowserPages` ignores the pointer while a press that began in the app is held, so
  drags can cross a page. The floating chat can rely on this.
- `node scripts/rail-e2e.cjs` from `apps/desktop` checks it in the built app.

### 2. Everything links (built)

- `fs.readFile` (`main/file-reader.ts`) reads only inside the given registered project or
  worktree after resolving symlinks. It shows the first 2 MB and detects binary files.
- `FilePane` is the read-only file tab: highlighted, reveals a line, and reloads when the
  file changes. File and agent tabs are the `opened` list in
  `lib/sessionRail.ts`; the fixed tabs need no entry.
- These open a file tab: tree entries, diff headers, file paths in tool rows, and
  Markdown links and inline code in the transcript. Inline code needs a folder or a line
  number to count as a path, because `event.key` looks like a file too. Paths outside the
  session's worktree are not links.
- Git rows open the uncommitted diff at that file.
- Closing a file tab returns to the tab it was opened from, or closes the rail if it was
  closed. Files, Diff, and file tabs stay mounted once visited, so they keep their place.
- Shortcuts are in `shared/rail-shortcuts.ts` and also work while a browser page has focus:

| Keys | Action |
| --- | --- |
| `Cmd/Ctrl+Shift+B` | Show or hide the rail |
| `Cmd/Ctrl+Shift+E` | Files |
| `Cmd/Ctrl+Shift+D` | Diff |
| `Cmd/Ctrl+Shift+F` | Focus layout (phase 3) |
| `Cmd/Ctrl+W` | Close the file tab or browser page |

### 3. Focus layout (built)

- `FloatingChat.vue` wraps the session view in both layouts and only changes its own
  CSS, so the draft, scroll position, and streaming turn carry on. The toggle is at the end
  of the rail's tab strip.
- `lib/floatingChat.ts` has the snap decision and the height limits. Layout and collapsed
  are per session in `lib/sessionRail.ts`; side, edge, and height are app-wide.
- The chat is 24rem wide and at least 20rem high. It must have no `transform` at rest: one
  would contain and clip the composer's popovers.
- Collapsed, the chat is hidden with `visibility` and keeps its size, so the transcript
  keeps its place.
- The composer is a size container. Below 30rem, which includes the split layout at its
  narrowest, the `composer-narrow` Tailwind variant tightens it. Model, effort, mode,
  reply language, and permissions share one menu, so the toolbar stays on one row.
- The bar stands out for pending approvals. The app has no separate signal for a question,
  so one asked in plain text looks like any finished turn.

### 4. Focus layout over the browser (built with phase 3)

Browser pages are `<webview>` elements, so app HTML can be drawn over them
([security/browser.md](../security/browser.md)). Two rules for the floating chat:

- Pages live in `BrowserPages.vue` and never move in the DOM, because moving a
  `<webview>` reloads it. The page follows whichever element has
  `anchor-name: --browser-page`.
- The chat needs a `z-index` above that layer.

### 5. Agents (built)

- `AgentPane.vue` is the read-only agent tab. It follows new work unless you scroll up.
- It opens from the agent's name in a "Delegated" row: `send_message` and `send_messages`
  for teammates, `Agent` for Claude's subagents. A subagent's tab links to its own subagents.
- A message to a role goes to any free instance, so it links once one of them has it in its
  transcript.
- A subagent's work arrives in the stream of the agent that started it
  (`forwardSubagentText`). `shared/subagents.ts` separates the two, so the main chat no
  longer shows it inline. The tab joins the stream with the transcript Claude saves, which
  is all there is after a restart.
- Only Claude Code reports what its subagents do; other harnesses' subagents are not links.

### 6. Auto-open and plugins (built)

- Open Diff in the split layout after the main agent's first successful file edit
  in a session. Subagent edits and shell commands do not trigger it.
- Skip it when the window is too narrow or the diff is empty, and while the user
  is in another rail tab. Any manual open or close in that session turns it off.
  Turn it off globally in Settings → General.
- The right panel renders `session.detail.tabs` in the existing sandboxed iframe.
  Each registration names a view from its plugin’s `renderer.views`. See the
  [plugin UI contract](../plugins/ui-contributions.md#session-detail-tabs).

## Later

Terminal as a rail tab, pop-out windows, file editing, side chat, split panes.

## Open

- Further product ideas.
- Whether agents should be able to open a tab through an MCP tool.
