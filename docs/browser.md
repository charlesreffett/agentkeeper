# In-app browser

The **Browser** tab in the right panel shows web pages beside a session. You can
browse in it yourself, and agents can use their own tabs to check their work.
[security/browser.md](security/browser.md) covers the threat model.

## Using the panel

Click a link to a local address, or a running server in the project actions bar.
You can also open the tab and type an address. Bare host names work. `localhost`
and private addresses default to `http`.

- **Tabs belong to a session.** Each session has its own list. Deleting the session
  closes its tabs. Tabs don't reopen after the app restarts.
- **Your tabs** use the project's profile. Cookies and sign-ins are kept on this
  computer and shared by the project's sessions. They are separate from your system
  browser and from other projects.
- **Agent tabs** have a robot icon and show the agent's last action. You can watch and
  click in them, but you can't type an address.
- The **More** menu has find, zoom, developer tools, and opening the page in the
  system browser. By default, `Cmd/Ctrl+F` and `Cmd/Ctrl+L` also work while the page has focus.
  So do the right panel's shortcuts, including `Cmd/Ctrl+W` to close the page.
  Change these keys in [Settings → Shortcuts](shortcuts.md).
- Reloading AgentKeeper's window loads each tab's address again. Text typed into a page is
  lost, and so is its back history.

Pages can ask for the microphone, the clipboard, and notifications. Everything else,
including the camera and location, is denied. Downloads ask where to save.

### Pages of a remote session

When a session runs on a server, `localhost` in its tabs means that machine, for you
and for its agents. Sessions on several machines can use the same port at the same time. A line under the address bar names it, such as
`localhost:5173 on alice@box`. Hot reload, cookies, redirects, and absolute `localhost`
URLs work as they do on the machine itself. A server on the same port of this computer
is never used.

- Opening an address opens its port. If a page needs another port, for example an API on
  `localhost:8080`, the panel says so and offers to allow it. Ports close with the
  project's last tab.
- **Open in system browser** serves the port on a free port of this computer, and opens
  that address. The menu beside a running server's address does the same, copies the
  address, and stops it.
- Each machine has its own cookies, even for the same project path.
- Other sites load over this computer's network. A system proxy is not used in these tabs.

[runtime/remote-previews.md](runtime/remote-previews.md) describes how it works.

### Showing an agent part of a page

- **Pick an element**, then click something on the page. The element's selector, role,
  name, HTML, main computed styles, and a cropped image are added to your message.
  Press Esc to cancel.
- **Annotate a screenshot** to draw a box on the visible page and add a note.

Nothing is sent until you send the message. Check what a picked element contains if
the page shows private data.

## Link rules

**Settings → Links & browser** sets where each kind of link opens: the AgentKeeper
browser, the system browser, or ask every time.

| Kind | Default |
| --- | --- |
| Local addresses (`localhost`, private networks) | AgentKeeper |
| Project servers (URLs of running project actions) | AgentKeeper |
| Documentation and code hosts | System browser |
| Everything else | System browser |

Hold Command (Ctrl on Windows and Linux) while clicking to use the other destination.
Opening the system browser always asks for confirmation, and so does any link a plugin
opens. Outside the sessions view, links
go to the system browser. A `localhost` link means the machine of the session or plan it
is in, and never opens in another machine's session.

## Agent tools

Project agents get these tools unless you turn off **Let agents use the browser**.
The setting is read when a session's agent starts.

| Tool | Purpose |
| --- | --- |
| `browser_open`, `browser_navigate`, `browser_close` | Manage tabs |
| `browser_snapshot` | Read the page as an accessibility tree with element refs |
| `browser_click`, `browser_type`, `browser_press` | Act on the page, by ref |
| `browser_wait_for` | Wait for text or a selector |
| `browser_screenshot` | Capture the visible page or one element |
| `browser_console`, `browser_network_errors` | Read errors, with a cursor for new entries only |
| `browser_eval` | Run a script, after approval |

Agents can't see or use your tabs, even in the same session. Their tabs start signed
out, and their cookies are erased when the session's last agent tab closes.

`browser_eval` asks for approval in every permission mode, including full access. To
allow it for one origin, add a [command policy](approvals.md) rule:

```json
{ "pattern": ["browser_eval", "http://localhost:3000"], "decision": "allow" }
```

## Testing

From `apps/desktop`:

```
node scripts/browser-e2e/run.cjs --only=tools   # agent tools in real Electron
pnpm build && node scripts/browser-e2e/run.cjs  # also the panel in the built app
```

Remote pages need the [runtime lab](runtime/smoke-testing.md):
`node scripts/previews-e2e/run.cjs` after `pnpm build`.

`--live` adds a real Claude session, which uses your account. `--shots=<dir>` saves
screenshots. macOS needs screen recording permission to include the page itself.


## Project verification evidence

From a session's project action bar, run setup, start dev, and click its ready
URL to open an agent browser tab owned by that session. Setup failures remain
visible in the bar; action history preserves output and offers Retry, including
failures before process launch. Retry uses the current trusted action definition.

Action history identifies the workspace, run ID, and revision receipt. Receipts
combine HEAD with tracked changes and untracked file contents. History refreshes
every ten seconds while mounted. Changed workspaces and unavailable revisions
(including older runs without receipts) show Historical rather than a current
passing check. Ignored files are outside revision receipts. Unreadable or large
untracked files make the revision unavailable.

Agents can call `browser_evidence` with an action run ID and their tab ID after
inspecting the page. It persists a screenshot, URL, capture time, session/tab
ownership, capture revision, and the tab's buffered console errors and failed
network requests. Inspect captures in action history. Captures are observations,
not an automatic assertion that the page passed verification. Each run permits
ten captures; existing captures are never silently replaced. Evidence remains
in application storage independently of closing a tab or deleting a worktree.

Agent tabs display their owning session. Browser partitions and tool tab lookup
are isolated by session; closing a worker's tab leaves other sessions' tabs open.
