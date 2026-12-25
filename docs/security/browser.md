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

Every tab is a `<webview>` guest: its own `webContents` in its own process. The app
renderer places the element, and `main/browser-host.ts` decides what it may be:

- **One-time tokens.** Main lists the pages to mount, each with a random token in its
  `src`. `will-attach-webview` refuses any element without a live token, so no other
  code in the app window can attach a guest.
- **Main sets every preference.** It discards what the element asked for (`preload`,
  `partition`, `webpreferences`) and applies `sandbox: true`, `contextIsolation: true`,
  `nodeIntegration: false` (also in frames and workers), `webSecurity: true`,
  `webviewTag: false`, and `allowRunningInsecureContent: false`. The host spreads
  `RENDERER_SECURITY_WEB_PREFERENCES`, so the two can't drift apart. Only the app's
  main window turns `webviewTag` on.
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

A tab of a remote runtime adds the runtime's id to the hash, so two machines never share
a profile, even for the same project path. The id of a disposable environment comes from
the environment and not from its address, which a provider may give to another machine later.

### Tabs of a remote runtime

`localhost` in these tabs is the runtime's machine. A page must reach neither this
computer's services through it nor more of the remote machine than someone opened.

- **The session decides.** A tab gets the connection of the machine in its session's ref.
  Main refuses any other pairing, and refuses to open a tab for a server without a
  connection instead of using this computer.
- **One way out.** The partition's proxy is a SOCKS gateway on this computer's loopback
  (`main/socks-gateway.ts`), with Chromium's loopback exception turned off. Every request
  of the partition is canceled until that proxy is set.
- **All spellings.** The gateway sends `localhost`, `*.localhost`, `127.0.0.0/8`, `::1`,
  the unspecified addresses, and IPv4-mapped forms to the runtime. It resolves other names
  itself and sends any that point at loopback there too, so DNS rebinding can't reach this
  computer. It connects to the addresses it checked.
- **Opened ports only.** The user or an agent opens a port by going to its address. A link,
  redirect, pop-up, or script in a page doesn't. The refusal is the same whether or not
  anything listens. The panel shows a few refused ports, and only the user can allow them.
  The runtime checks again, and dials nothing but its own loopback.
- **WebRTC** can't use UDP outside the proxy.
- The rule that blocks AgentKeeper's own development ports doesn't apply here, because the
  gateway can't reach them.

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
- **Keyboard.** Agent typing is addressed to the page's own `webContents`. DevTools
  `Input` key commands must not be used: for a `<webview>` they go to whatever has focus
  in the window, so an agent could type into the composer or press an approval button.
- **Focus.** An agent's click would move the user's keyboard focus into the page. The
  app gives it back at once, and drops keys pressed in that moment.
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
existing confirmation. The app sends the machine a link came from along with it. A link
without a trusted click counts as this computer's, so a plugin can't reach a server's
ports.

## Review against existing boundaries

| Boundary | Relation |
| --- | --- |
| `renderer-security-policy.ts` | Same web preferences. The app renderer allows every permission except camera and video. That default suits trusted code only, so tabs use their own deny-by-default handlers on their own sessions. |
| `plugin-sandbox.ts` | Same pattern: own partition, denied permissions, scheme filter on `webRequest`. Plugin sandboxes have a preload and no network. Tabs are the opposite. |
| `navigation-policy.ts` | `isTrustedRendererNavigation` still pins the app window to its entry document. Tabs never share that window's `webContents`. |

## Residual risks

- Pages can send requests to local services, as in any browser. Chromium's CORS and
  local-network rules apply.
- While a remote tab or forwarded port is open, other programs on this computer can connect
  to its loopback listener and reach the opened ports, as with `ssh -L`. Chromium can't
  authenticate to a SOCKS proxy. Web pages can't use the gateway, which drops anything
  that isn't SOCKS.
- A name such as `lvh.me` that resolves to 127.0.0.1 leads to the runtime in a tab, but to
  this computer when opened in the system browser. Only literal loopback addresses are
  forwarded there.
- A page is drawn inside its element, with app menus, dialogs, and messages above it. The
  address bar sits outside it, so a page can't draw over the URL shown there.
- A compromised app renderer can control the pages it embeds. It could already reach
  everything in the app, so this adds no new access in practice.
- Approving `browser_eval` hands the result to the model. The approval shows the
  full script and origin.
- User tabs keep cookies on disk unencrypted by AgentKeeper, as Chromium does for the
  profile.
