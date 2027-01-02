# Device protocol, version 1

How a phone or another computer pairs with a runtime and talks to it. The
runtime side is `main/remote/device-server.ts`; `scripts/device-client.cjs` in
`apps/desktop` is a complete client in about 80 lines, and the iOS app's is
`Network/DeviceSocket.swift`. `main/remote/device-protocol.vectors.json` holds test
vectors that both the runtime and the iOS app check. The threat model is in
[docs/security/runtime-access.md](../security/runtime-access.md).

The HTTP API and `/ws` for bearer tokens are unchanged. A client that supports
this protocol does not need them.

## Pairing link

```
agentkeeper://pair?v=2&url=https%3A%2F%2F192.168.1.20%3A57372&fp=<hex>&tls=pinned&as=alice%40box&scopes=read%2Ccontrol&access=ask&code=akp_<codeId>.<secret>
```

| Parameter | Meaning |
| --- | --- |
| `v` | `2`. Links without it are the older token links (`url`, `token`, `fp`) |
| `url` | Base address. Repeated when there are several; try them in order |
| `fp` | SHA-256 of the DER certificate, lowercase hex |
| `tls` | `pinned`: accept exactly the certificate `fp` names. `system`: validate against the system trust store instead, because the certificate renews |
| `as` | `owner@host`. Show "This device will act as …" before pairing |
| `scopes` | What the device will be allowed to do, comma separated: `read`, `control`, `admin`, `owner`. Refuse a link with a scope you do not know |
| `access` | The most access its sessions may have: `read`, `ask`, `edit`, or `full` |
| `code` | `akp_`, the code id, `.`, the secret (32 bytes, base64url) |

A code works once and for five minutes. The link is a secret; do not log it.

Show `as`, `scopes`, and `access`, and ask before connecting: any web page or
message can open a link. The welcome repeats all three. If it differs from the link,
call `device.unpair` and stop. The runtime decides what is granted; the link only
announces it. Refuse a link that repeats or lacks a value.

## Connection

Open a WebSocket to `/device` on the address, with `https` replaced by `wss`.
Plain HTTP is answered with 426. Do not send an `Origin` header (403). Too many
attempts from one address give 429.

Every text message is one JSON-RPC 2.0 message. Binary messages are refused.
Values JSON lacks are tagged: `{"$ak":"bytes","v":"<base64>"}`,
`{"$ak":"date","v":"<ISO 8601>"}`, and `{"$ak":"undefined"}`. A method that
returns nothing answers `{"$ak":"undefined"}`.

Until the client has authenticated, it has 20 seconds and 64 KB in total. After
that a message may be up to 24 MB.

### 1. Challenge

```
→ device.hello { "nonce": clientNonce, "protocol": 1 }
← { "nonce": serverNonce, "protocol": 1 }
```

Both nonces are 32 random bytes in unpadded base64url (43 characters). The
challenge belongs to this connection and can be answered once, right or wrong.

### 2a. Pair (first time)

Create a P-256 key, in the Secure Enclave where there is one. Then build this
text, joined with `\n` and no trailing newline:

```
agentkeeper-device-pair-v1
<fingerprint>
<codeId>
<serverNonce>
<clientNonce>
<publicKey>
```

```
→ device.pair {
    "codeId", "name", "publicKey",
    "proof":     base64url(HMAC-SHA256(key = SHA-256(secret), text)),
    "signature": base64url(ECDSA-P256-SHA256(text))
  }
← welcome
```

- `fingerprint` is the SHA-256 of the certificate **this connection was served
  with**, computed by the client. With `tls=pinned` it must equal `fp`; stop
  otherwise.
- `publicKey` is the DER SubjectPublicKeyInfo with an uncompressed point, in
  unpadded base64url. CryptoKit: `publicKey.derRepresentation`.
- `signature` is DER encoded. CryptoKit: `signature.derRepresentation`.
- `secret` is hashed as the text in the link, not as decoded bytes.

Store `device.id`, the key, the addresses, and the fingerprint.

### 2b. Authenticate (every later connection)

```
agentkeeper-device-auth-v1
<fingerprint>
<deviceId>
<serverNonce>
<clientNonce>
```

```
→ device.authenticate { "deviceId", "signature" }
← welcome
```

A desktop with the `owner` scope adds `"runtime": true`. After the welcome, the
connection speaks the [runtime protocol](../plans/headless-runtime.md) that SSH
connections use, starting with `runtime.hello`, and the methods below do not apply. Each
WebSocket message holds exactly one JSON-RPC frame. Without the scope, the field is
ignored.

### Welcome

```json
{
  "device": { "id": "…", "name": "My phone", "scopes": ["read", "control"], "maxAccess": "ask" },
  "runtime": { "identity": "alice@box", "owner": "alice", "host": "box", "profile": "default", "version": "…" },
  "protocol": 1
}
```

Hide what `scopes` and `maxAccess` rule out. The runtime checks both anyway.

### Closing

| Code | Meaning | Client should |
| --- | --- | --- |
| 4401 | Not authenticated, or the attempt failed | Not retry the same request in a loop |
| 4403 | The device was revoked | Stop connecting and offer to pair again |
| other | Network, restart, or a client too slow to keep up | Reconnect with backoff, then reload |

The runtime pings every 30 seconds and drops a client that misses one round,
or four for a connection in the runtime protocol.

## Methods

Parameters are always an object. A successful call that has nothing to say
returns `{ "ok": true }`.

| Method | Scope | Parameters |
| --- | --- | --- |
| `device.self` | any | – |
| `device.unpair` | any | – |
| `events.subscribe` | any | `topics`, `sessions?` |
| `sessions.list` | read | – |
| `sessions.get`, `.status`, `.plan`, `.commands`, `.invocables` | read | `id` |
| `sessions.transcript` | read | `id`, `limit?`, `before?` |
| `sessions.create` | control | `projectPath`, `prompt`, `useWorktree?`, `branch?`, `model?`, `harnessId?`, `effort?`, `permissionMode?`, `roleId?`, `agencyKey?`, `attachments?` |
| `sessions.input` | control | `id`, `text`, `attachments?`, `delivery?` (`queue` or `steer`) |
| `sessions.target` | control | `id`, `harnessId`, `model`, `revision?` |
| `sessions.stop`, `sessions.delete` | control | `id` |
| `sessions.dismissError` | control | `id` (a session or one agent); clears a usage limit or error without running anything |
| `queue.list` | read | `sessionId` |
| `queue.sendNow` | control | `sessionId` |
| `queue.update` / `queue.remove` | control | `id`, `text` / `id` |
| `approvals.list` | read | `sessionId?` |
| `approvals.decide` | control | `id`, `optionId`, `message?` |
| `workflows.gates` | read | – |
| `workflows.decide` | control | `runId`, `stepId`, `attempt`, `approved`; approving needs full access |
| `usage.limits` | read | `refresh?` |
| `usage.summary` | read | `rangeDays`, `groupBy` |
| `usage.continue` / `usage.setAutoContinue` | control | `agentId` / `agentId`, `enabled` |
| `options.newSession` | read | `projectPath?` |
| `options.invocables` | read | `projectPath?`, `harnessId?` |
| `settings.get`, `harnessUpdates.get`, `voice.status` | read | – |
| `voice.transcribe` | control | `audio` (tagged bytes, up to 9.6 MB) |
| `voice.synthesize` | control | `text`; returns `{ chunks: [{ mime, bytes }] }` |
| `voice.manage` | admin | `action` (`setup`, `start`, `stop`, or `use`) |
| `harnessUpdates.check` / `harnessUpdates.run` | admin | – / `harnessId` |
| `runtime.call` | admin | `method`, `params` (a list) |

Results have the same shape as the matching HTTP route. `runtime.call` reaches
the channels in `RUNTIME_CHANNEL_KEYS`, except `workflows:configure`, plus
`settings.get` and `settings.update`. Settings come back with credentials masked, and an update that
contains a masked value is refused, so send only the keys being changed.

For a device without `admin`, some results say what it may do, so that a client can
hide the rest: sessions and permission modes carry the `access` level they need, and
each approval option carries `permitted`.

A session created without `permissionMode` gets the most access the device may
use. Voice needs the desktop app connected to its own local runtime, and answers
503 anywhere else.

### Errors

`error.message` is meant for people. `error.data.status` follows HTTP: 400 bad
request, 403 beyond this device, 404, 409 conflict or no longer pending, 429, 503.
`-32601` is an unknown method and `-32001` means not authenticated. From
`device.pair`, `-32001` means the code was refused, unless `status` is 429: then there
were too many attempts, and the code may still be good. `-32004` is a protocol version
the runtime does not speak. A request
whose answer was lost may still have run: reload before repeating it.

## Events

```
→ events.subscribe { "topics": ["session.*", "approvals.changed"], "sessions": ["<session id>"] }
← { "seq": 1234 }
⇠ events.event { "seq", "at", "topic", "payload" }
```

`topics` accepts exact names, `family.*`, and `*`. A new subscription replaces the
last one. `sessions` limits `session.event`, which carries the transcript, to
those sessions; other topics are not affected.

`session.event` payloads also carry `speakable` (the text to read aloud, in pieces),
`activityLabel` (what a tool call is doing), and `subagentProse` (true for a
subagent's own text, which the main conversation leaves out).

With `read`: `session.created`, `.deleted`, `.event`, `.status`, `.stats`,
`.queue`, `agency.scaling`, `approvals.changed`, `models.changed`,
`harnessUpdates.state`, `usage.limits`, `plans.updated`, `plans.progress`,
`commands.changed`. Every other topic needs `admin`.

There is no replay in version 1. After connecting, subscribe first and then load
state, so nothing falls between the two.
