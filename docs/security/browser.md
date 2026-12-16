# In-app browser: threat model and security design

AgentKeeper can show web pages inside the app and let an agent drive them. Web
pages are hostile input, and an agent that reads them can be talked into things
by them. This document says what is protected, from whom, and by which control.
[docs/browser.md](../browser.md) covers how to use the feature.

## Assets

| Asset | Why it matters |
| --- | --- |
| App IPC (`window.agentkeeper`) | Starts agents, runs commands, edits settings. Reaching it from a page is full compromise. |
| OS keychain | Provider keys, plugin secrets, remote-access tokens. Only main reads it. |
| Local files | `file:` pages could read the disk. |
| Signed-in state in browser tabs | Cookies and storage from sites the user logged in to. |
| Other sessions' tabs | One task's agent must not read or drive another's pages. |
| The system clipboard | Often holds passwords and tokens. |
| Local network services | Dev servers, routers, databases with HTTP consoles. |

## Attackers

1. **A malicious page**, opened by the user, by an agent, by a redirect, or inside
   a frame. It runs arbitrary script in its own renderer. We also assume it may
   compromise that renderer process.
2. **A prompt-injected agent.** Page text, console output, or a repository file
   persuades the agent to use its browser tools against the user.
3. **A plugin view** that tries to use link opening to reach the local network.

Out of scope: an agent with full shell access. It can already run `curl` or start
its own browser. The controls below make sure the browser tools add no access to
the app, to the user's signed-in state, or to other sessions. They do not confine
the agent itself.

## Controls

### Page isolation

Every tab is a `WebContentsView` owned by `main/browser-host.ts`, with:

- `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` (also in
  frames and workers), `webSecurity: true`, `webviewTag: false`,
  `allowRunningInsecureContent: false`. These are the same values as
  `RENDERER_SECURITY_WEB_PREFERENCES`, and the host spreads that constant so the
  two can't drift apart.
- **No preload.** There is no bridge object to attack. `window.agentkeeper` is
  undefined in every page.
- Dropping a file on a page doesn't navigate to it.

Main's event broadcasts (session updates, terminal output) go through
`appWebContents()`, which leaves browser tabs out. A compromised page renderer
therefore never receives them. IPC handlers for the browser accept calls only
from the main renderer's top frame.

### Partitions

| Tab owner | Partition | Lifetime |
| --- | --- | --- |
| User | `persist:ak-browser-<hash of project path>` | Kept on disk, shared by that project's sessions |
| Agent | `ak-agent-browser-<random>`, one per session | In memory, gone when the session's last agent tab closes |

No browser tab ever uses the app's own default session. An agent starts with no
cookies, and can't reach the user's. Agents in one agency share the session, so
they share its agent tabs.

### Navigation

`navigation-policy.ts` decides. A page may load `http:` and `https:` URLs and
`about:blank`. Blocked:

- `file:`, `devtools:`, `chrome:`, `javascript:`, `data:` documents, and every
  other scheme;
- URLs that carry a user name or password;
- the app renderer's own origin, and in development the app's debugging port.

The check runs before `loadURL`, on navigation, on redirects, on frame
navigation, and again on every network request of the partition, so a missed
event can't open a hole. Links to external protocols (`mailto:`, `vscode:`) are
refused through the permission handler.

`window.open` never creates a native window. The URL opens as a new in-app tab with
the same owner, session, partition, and rules. Tabs are capped per session, which also
bounds pop-up floods. The new tab gets no `opener`.

### Permissions, downloads, dialogs

- Permissions are denied by default. For **user** tabs, microphone,
  clipboard access, and notifications ask through a native dialog that names the
  origin. The answer holds for that origin until the tab closes. Camera, location, screen
  capture, USB, HID, serial, Bluetooth, full screen, and everything else are
  denied without asking.
- **Agent** tabs get no permissions and are never asked about.
- Downloads in user tabs open a save dialog. Nothing is written until the user picks
  a place, and files are never opened. Downloads in agent tabs are canceled.
- Client certificates are never offered. Certificate errors fail the load.
- `alert`, `confirm`, and `prompt` are off in agent tabs. File choosers opened by
  an agent's click are intercepted and dismissed.

### Chrome DevTools Protocol

Only main attaches the debugger, through `webContents.debugger`. Pages can't see it
and no port is opened for it. Agents get a fixed set of tools, not raw protocol access.

- **Scope.** Tools look up tabs by the calling session, taken from the MCP server's
  own closure and never from tool arguments. They find only tabs the *agent* owns.
  A user's tab in the same session is invisible to the agent, because it can hold
  the user's signed-in state. The element picker is how a user shares part of one.
- **Script evaluation.** `browser_eval` is the only way to run script, and so the
  only way to read cookies or storage. It asks for approval in every permission mode,
  including full access, unless a command policy rule allows it. The request is
  evaluated as the command `browser_eval <origin> '<expression>'`. Approval is
  bound to the document it was asked for. If the page navigates meanwhile, the
  script doesn't run.
- **Clipboard.** Copy, cut, and paste shortcuts are refused, so an agent can't paste
  the user's clipboard into a page. Agent key presses never reach app menus.
- **Files.** There is no upload tool.
- **Untrusted output.** Snapshots, console messages, and evaluation results are
  labeled as page content, not instructions. This lowers the risk of prompt
  injection but doesn't remove it. The scoping above is what limits the damage.

### Links

Links in the app are routed by the user's rules in Settings → Links & browser. A link
that main receives without a trusted click (a plugin view calling `openExternal`) never
opens silently, whatever the rules say. Plugins have no network access, and a URL could
carry data out or reach a local service. Opening the system browser always shows the
existing confirmation.

## Review against existing boundaries

| Boundary | Relation |
| --- | --- |
| `renderer-security-policy.ts` | Same web preferences. The app renderer allows every permission except camera and video. That default suits trusted code only, so tabs use their own deny-by-default handlers on their own sessions. |
| `plugin-sandbox.ts` | Same pattern: own partition, denied permissions, scheme filter on `webRequest`. Plugin sandboxes have a preload and no network. Tabs are the opposite. |
| `navigation-policy.ts` | `isTrustedRendererNavigation` still pins the app window to its entry document. Tabs never share that window's `webContents`. |

## Residual risks

- Pages can send requests to local services, as in any browser. Chromium's CORS and
  local-network rules apply.
- A native view paints above the app's HTML. The panel hides it while a dialog or
  menu overlaps it. Its bounds are clamped to the window, and the address bar sits
  outside it, so a page can't draw over the URL shown there.
- Approving `browser_eval` hands the result to the model. The approval shows the
  full script and origin.
- User tabs keep cookies on disk unencrypted by AgentKeeper, as Chromium does for the
  profile.
