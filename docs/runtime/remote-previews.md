# Remote previews and port forwarding

How a page served on a runtime's machine reaches the desktop. For using it, see
[browser.md](../browser.md#pages-of-a-remote-session). For the threat model, see
[security/browser.md](../security/browser.md#tabs-of-a-remote-runtime).

```
in-app tab ── SOCKS gateway ─┐                       ┌─ dev server
                             ├─ runtime connection ──┤  (runtime's loopback)
system browser ─ listener ───┘   (SSH stdio, …)      └─ …
```

## Streams

TCP connections travel inside the JSON-RPC connection as notifications, so any
transport that carries RPC carries them. There is no `ssh -L` and no extra port.

| Method | Direction | Meaning |
| --- | --- | --- |
| `forward.allow {port}` | client → runtime | Opens a port for this connection |
| `forward.revoke {port}` | client → runtime | Closes it and its streams |
| `forward.connect {id, port, host}` | client → runtime | Dials it. The client picks `id`. `host` is a loopback name or address |
| `forward.data {id, data}` | both | Up to 16 KiB, base64 |
| `forward.end {id}` | both | Half-close: no more data this way |
| `forward.reset {id}` | both | The stream broke |
| `forward.credit {id, bytes}` | both | The reader consumed bytes of this stream |
| `forward.ack {bytes}` | both | Bytes arrived, read or not |

There are two windows in each direction. Each stream may hold 256 KiB unread, so a
stream nobody reads stops only itself. All streams together may have 512 KiB on
the wire, so an RPC reply or an approval never waits behind more than that. Streams
with data take turns.

Opened ports and streams belong to one connection and end with it. The client opens
its ports again after a reconnect, when something next connects. While
disconnected, new connections fail at once.

## Desktop

`RuntimePorts` (`main/runtime-ports.ts`) holds everything for one server. There is
one per server connection, and `runtimePorts(runtimeId)` finds it:

- `proxyFor(partition)`: the port of that browser partition's SOCKS gateway. The page
  keeps its own URL, so nothing needs rewriting.
- `openPort(partition, port)`, `blockedPorts(partition)`, `release(partition, forget)`:
  what pages in that partition may reach.
- `forward(port)`, `stopForward(port)`, `listForwards()`: a listener on
  `127.0.0.1` and a free port, for programs outside AgentKeeper.

All listeners bind to `127.0.0.1` only. `BrowserHost.create({ runtime })` ties a tab
to a runtime. `null` means this computer, and those tabs use no gateway. The runtime
must be the one in the session's ref, or `create` throws.

Tabs and forwards survive a dropped connection. They close when that server is edited,
turned off, or removed. Other servers are not affected.
