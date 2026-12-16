# Right rail

Status: draft baseline, 2026-12-15. Product ideas beyond the baseline are still
to be added (see "Open").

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

### 1. Session-scoped, resizable rail

- Add the surface union and the per-session store, with unit tests for open,
  focus, close, persistence, and session deletion.
- Mount Files, Git, Diff, and Browser from the store, on session routes only.
- Add drag and keyboard resizing, the minimum chat width, and the narrow sheet.
- Fix the header label and the terminal's starting directory.
- Update callers: `BranchSwitcher`, `OpenDiffChip`, `MessageInput`, `DiffPane`,
  and `settingsStructure.test.ts`, which asserts on the old `v-if`.

Done when switching between two worktree sessions restores each one's tabs and
diff source.

### 2. Everything links

- Add `fs.readFile` through the four-file IPC path. Limit it to registered
  projects and worktrees after resolving symlinks, cap the size, and detect
  binary files.
- Add a read-only file tab with Shiki highlighting and reveal-line.
- Link tree entries, paths in the transcript, and diff headers to file tabs, and
  Git rows to the diff at that file.
- Closing a tab opened from a link returns to where it was opened.
- Add shortcuts for toggle rail, diff, files, and close tab.

### 3. Focus layout

- Add the layout toggle, the floating chat, and a shortcut.
- Make the composer and its pickers usable at the narrow width.
- Unit test the snap decision (start, pointer position, height, result) as a
  pure function.

Done when a streaming turn and an unsent draft survive toggling, moving, and
collapsing.

### 4. Focus layout over the browser

The in-app browser shipped separately, using a `WebContentsView` for isolation
([security/browser.md](../security/browser.md)). A native view paints above all of
the app's HTML, and the Browser tab hides the page whenever app UI overlaps it. A
floating chat would therefore blank the page for as long as it is open.

Spike these before building:

1. Shrink the page so the chat sits beside it instead of over it. Simple and keeps
   the security model, but the chat no longer floats.
2. Render the chat in its own view stacked above the page. It floats, but it is a
   second renderer, so the draft, scroll position, and streaming must be synced.
3. Move pages to `<webview>`, which layers with HTML. It reopens a security
   decision: `webviewTag` is off on purpose.

Until one is chosen, the focus layout covers Files, Git, and Diff, and the collapsed
chat bar needs a place outside the page area in the Browser tab.

### 5. Agents

- Add an agent tab that shows a teammate's transcript beside the main chat.
- Open it from the subagent's entry in the transcript.

### 6. Auto-open and plugins

- Open Diff in the split layout after the main agent's first successful file edit
  in a session. Subagent edits and shell commands do not trigger it.
- Skip it when the window is too narrow or the diff is empty, and while the user
  is in another rail tab. Any manual open or close in that session turns it off.
  Include a setting.
- Render `session.detail.tabs` as plugin tabs in the existing sandboxed iframe.
  This needs an SDK contract change, because a contribution does not name a view
  today.

## Later

Terminal as a rail tab, pop-out windows, file editing, side chat, split panes.

## Open

- Further product ideas.
- Whether agents should be able to open a tab through an MCP tool.
