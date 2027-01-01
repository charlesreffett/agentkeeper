# Remote access

AgentKeeper can accept connections from two kinds of client. The runtime serves
both, so on a server they work with no desktop app connected:

- **MCP endpoint**: Claude Code, Codex, and other MCP clients inspect and drive
  AgentKeeper. Default port 57373, reachable from this computer only.
- **Phone companion**: the iOS app follows and steers sessions. Default port
  57372, reachable from the local network.

Both are off by default and are configured in **Settings → Connections → Sharing & access**.
An endpoint opens its port only while something could use it: a valid token, a
paired device, or an open pairing code.

## Connect an agent

1. Turn on the MCP endpoint.
2. Create a token, choosing its permissions and expiry. The token is shown once;
   AgentKeeper stores only its hash.
3. Run the setup command the page shows for your client. For example:

```sh
claude mcp add --transport http agentkeeper http://127.0.0.1:57373/mcp \
  --header "Authorization: Bearer <token>"
```

```sh
export AGENTKEEPER_TOKEN=<token>
codex mcp add agentkeeper --url http://127.0.0.1:57373/mcp \
  --bearer-token-env-var AGENTKEEPER_TOKEN
```

Codex reads the variable each time it starts, so set it in your shell profile.

With the self-signed certificate, the client must also trust it. AgentKeeper
writes the public certificate to `remote-certificate.pem` in its data folder.
Point `NODE_EXTRA_CA_CERTS` (Claude Code) or `CODEX_CA_CERTIFICATE` (Codex) at it
wherever you run the client. On another computer, copy the file there first.

## Pair a device

A paired device holds its own key instead of a shared token, and you can limit how
much its sessions may do. The iOS app and other clients of the [device
protocol](runtime/device-protocol.md) pair this way. Older iOS builds need a token, as
described below.

1. In **Settings → Connections → Sharing & access**, turn on phone access with a certificate.
2. Open **Pair a device with its own key**, choose what it may do, and create a
   code. The page shows who the device will act as.
3. Within five minutes, scan the code in the iOS app, open the link on the phone, or
   paste it in the app's settings. It works once.
4. The phone shows the account it will act as and what it may do. Check both, then
   choose **Pair**.

On a server:

```sh
agentkeeperd pair --enable                        # read and control, sessions that ask
agentkeeperd pair --scopes read,control --access edit
agentkeeperd pair --scopes admin                  # everything you can do
agentkeeperd devices                              # list; add "revoke <id>" to remove one
```

`--enable` turns on phone access for the local network with the self-signed
certificate if it is off. [Remote access to a runtime](security/runtime-access.md)
explains the limits.

The iOS app can save several computers. Tap the name above the session list to switch.
It connects straight to the one shown, so the phone must be able to reach that
computer's network. What a phone may not do is hidden or explained. If the phone was
removed, or the computer's certificate changed, the app says so and offers to pair again.

## Connect another computer

Another AgentKeeper desktop can use this computer as a runtime. Under **Sharing &
access**, create a link under **Another computer** and paste it into **Add Runtime**
there. On a server, run `agentkeeperd pair --computer --enable`. The link gives full
control of this account, like an SSH login, so it is offered only to the owner and
phones do not accept it. See [HTTPS and SSH
routes](runtime/running-a-server.md#https-and-ssh-routes).

## Pair a phone with a token

Turn on phone access, create a pairing code, and scan it on the iOS app's Setup
screen. The code holds the address, the token, and, with a self-signed
certificate, its fingerprint. Treat it like a password.

A runtime on a server always encrypts. On your own computer, the phone endpoint
still defaults to plain HTTP, because iOS builds from before
certificate pinning cannot connect any other way. **On plain HTTP, anyone on the
network can read the token and your sessions.** Once the phone runs a build that
can scan pairing codes, switch encryption to the self-signed certificate and pair
again. A phone paired with the old shared secret keeps working: the secret
becomes a token the first time this version starts, and can be revoked like any
other. The iOS app offers to pair such a phone again with its own key. Doing so does not
revoke the token, so revoke it yourself afterwards.

## Permissions

| Scope | Allows |
|---|---|
| `read` | Projects, sessions, transcripts, plans, usage |
| `control` | Start, message, and stop sessions; answer approvals |
| `debug` | Logs, diagnostics, database queries, screenshots (MCP only) |
| `admin` | Devices, secrets, settings, trust, and full access (paired devices only) |
| `owner` | What an SSH login allows, including automatic workflow runs (another computer's desktop only) |

**`control` is equivalent to a shell on this computer.** Agents run commands, full
access is the default permission mode, and a token with `control` can also answer
the approvals that would stop them. Give it only to clients you trust that far, or pair a device, which can be held
to less.

Scopes do not imply each other, so a client that starts sessions and reads their
output needs both `read` and `control`. The phone API requires `read` for `GET`
requests and the WebSocket, and `control` for everything else.

### MCP tools

| Scope | Tools |
|---|---|
| `read` | `list_projects`, `list_sessions`, `read_session`, `get_session_status`, `get_usage`, `list_plans`, `get_plan` |
| `control` | `start_session`, `send_to_session`, `stop_session`, `decide_approval` |
| `debug` | `get_logs`, `get_harness_diagnostics`, `db_query`, `get_app_state`, `screenshot_window` |

A client sees only the tools its token allows. Over MCP, sessions can start only
in projects already registered in AgentKeeper.

Transcripts and logs are text written by other agents. A client that reads them
can be exposed to prompt injection, which is a reason not to combine `read` and
`control` without need.

### Debug tools

Debug tools answer only direct connections from this computer, in "This computer
only" mode. They refuse every request in the other modes, and any request that
carries forwarding headers.

- `get_logs` reads the last 5,000 log entries of the runtime, held in memory, or
  of the desktop app with `process: "desktop"`.
- `db_query` runs one `SELECT` on a read-only connection, in a separate process
  that is killed after five seconds. The `remote_tokens`, `remote_devices`, and
  `plugin_storage` tables are blocked.
- `screenshot_window` returns the window as it looks. Nothing in it is redacted.
- `get_app_state` and `screenshot_window` are listed only while the desktop app is
  connected to its own local runtime.

Speech for the phone works the same way: the engines belong to the desktop, so a
server answers 503.

## Redaction

Text returned by MCP tools, and every captured log entry, has likely secrets
masked: fields with names like `token` or `apiKey`, environment and header maps,
known key formats, and keychain values the app has used since it started. This is a safety net, not a boundary. A secret in an
unfamiliar format, or one a query renames or splits, passes through. The phone
API masks settings but returns transcripts as they are.

## Tokens and activity

Revoking a token takes effect at once: the next request fails, and its open MCP
sessions and WebSockets are closed. Work it already started keeps running; stop
that from the app. Resetting app settings revokes every token and discards the
self-signed certificate.

**Recent activity** lists requests with their token, result, and source address.
Entries are kept for 30 days, up to 10,000. Rejected requests without a valid
token are limited to 30 entries per minute, so a flood cannot push out real
activity. Requests refused by the Host or Origin check appear only in the log.

## Connection layer

`main/remote/listener.ts` decides what may reach an endpoint before any token is
checked.

| Mode | Binds | Accepted `Host` | Encryption |
|---|---|---|---|
| This computer only | `127.0.0.1`, `::1` | loopback names | optional |
| Local network | one interface, or all | IP addresses, this computer's names, allowed names | required for MCP |
| Reverse proxy | `127.0.0.1`, `::1` | loopback names, allowed names | at the proxy |

- **Host check.** A web page can point its own domain at your computer (DNS
  rebinding), but the browser still sends that domain as `Host`, so the request is
  refused with 421. The phone endpoint skips this check on the local network so it
  can be reached through VPN and router names; every route there needs a token,
  which such a page does not have.
- **Origin check.** Browser requests from another origin are refused with 403.
- **Forwarding headers** are believed only in proxy mode, and only from the
  trusted proxy addresses.
- **Certificates.** The self-signed key is kept in the OS keychain and reused, so
  pinned clients keep working. Replacing it means pairing again. You can supply
  your own certificate and key files instead.

Do not put a reverse proxy in front of "This computer only" mode. A proxy that
adds no forwarding headers looks like a local client, which would open the debug
tools to whoever can reach it. Use proxy mode, where debug tools are always
refused.

### Connection layer — revisit for domain routing

Reaching AgentKeeper from outside the local network currently takes your own
reverse proxy or VPN. Built-in domain routing (a tunnel or relay) is not designed
yet. What exists to build on:

- Endpoints depend only on the `Listener` interface (`port`, `urls`,
  `fingerprint`, `close`) and the `RequestContext` passed with each request. A
  tunnel needs to produce those two, and can leave the service, tokens, and tools
  alone.
- A tunnel must always report `local: false`, even if its agent connects from
  loopback. Debug access depends on it.

Questions to settle first:

- **Who ends TLS.** If a relay does, it can read tokens and transcripts. Passing
  TLS through keeps the traffic private but needs a certificate on this computer.
- **Certificates for a domain.** Pinning suits addresses on the local network. A
  domain should use a publicly trusted certificate, with renewal; a fixed pin
  would break at each renewal. iOS pinning has been verified against an IP address
  only, and App Transport Security may reject self-signed certificates for domain
  names.
- **Host and Origin rules.** The public name has to join the allowed hosts, and
  the phone endpoint's exemption should not carry over to a public address.
- **Abuse limits.** There is no rate limit on failed tokens. Tokens have 256
  random bits, so guessing is not the concern; load is.
- **Token strength.** Bearer tokens that never expire are reasonable on a local
  network. Public access may call for mandatory expiry, OAuth, or tokens bound to
  a device.

## Verify

After `pnpm build`, from `apps/desktop`:

```sh
node scripts/remote-e2e.cjs          # real app, temporary profile
node scripts/remote-e2e.cjs --live   # also starts a real Claude session
node scripts/device-e2e.cjs          # headless runtime, stub harness, no logins
```

## Compatibility and reconnection

Authenticated `/api/health` responses advertise application `protocolVersion`,
`minProtocolVersion`, capabilities, and `controlReplay: false`. MCP clients can
read the same contract with `connection_capabilities`; MCP transport negotiation
remains separate. Version 1 is the current application contract. Requests that
supply an unsupported `X-AgentKeeper-Protocol` receive HTTP 426 before dispatch,
including WebSocket upgrades. Headerless older clients remain supported by the
desktop; the updated phone requires a version-1 desktop when pairing/connecting.

The phone retries session/list subscriptions with bounded exponential backoff.
A successful transport ping precedes the connected indicator, and a new
subscription refreshes session details, history, queue, plan, approvals, and
status from desktop state. While disconnected, the session view labels displayed
content as saved state. Periodic pings close unresponsive session/list sockets.
Harness-update subscriptions reconnect and receive a fresh desktop snapshot.
Old connection termination callbacks cannot close a replacement connection.

Only subscriptions reconnect automatically. Control requests perform a protocol
health check first and are never automatically replayed. A dropped response or
server failure after a control request reports that its outcome may be unknown;
inspect refreshed desktop state before explicitly retrying. Authentication and
protocol incompatibility stop the session/list retry loop and display the error.
