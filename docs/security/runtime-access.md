# Remote access to a runtime: threat model and security design

A runtime acts as one OS account. Whoever can start a full-access session on it
can do anything that account can. This document covers who may connect over the
network, what each may do, and what enforces it. [Remote
access](../remote-access.md) covers use; the [device
protocol](../runtime/device-protocol.md) is the wire format.

## Linked runtimes

An execution grant lets the source run full-access workers as this OS account.
The project list restricts which checkout can be selected at launch. A worker
can still access other files and credentials available to that account. Use
separate OS accounts for collaborators who should have different access.

The same grant moves commits for assignments. The source sends history only to a
clone that shares an ancestor with it. Returned commits are untrusted: Git checks
every object, they land under a private ref, and nothing is checked out until
someone integrates them. Review them before running or merging them.

Revoking a link blocks further peer requests. Check the destination’s sessions
and stop any active workers there if necessary.

## Assets

| Asset | Why it matters |
| --- | --- |
| The account's shell | Full-access sessions, terminals, and project actions all run commands |
| Credentials on the runtime | Harness logins, plugin secrets, the TLS key |
| Transcripts and project files | Source code, and whatever agents have read |
| The list of devices and tokens | Adding one is lasting access |

## Attackers

1. **Someone on the network**, able to read, change, relay, and replay traffic.
2. **A web page** open in a browser that can reach the port.
3. **A lost or stolen device**, or a copy of its stored data.
4. **A limited device** whose holder, or malware on it, tries to get more than it
   was given.
5. **A client that leaks**: a token in a shell history, a pairing link in a chat.

Out of scope: other processes running as the same account, and root. They can
read the database and the runtime's memory already. An admin or owner device is the
owner by design.

## Who can connect

| Client | Credential | Most it can hold |
| --- | --- | --- |
| The desktop, `agentkeeperd` CLI | The account itself, through a private socket or SSH | everything |
| Paired device | Its own P-256 key | `read`, `control`, `admin` |
| Another computer's desktop | Its own P-256 key | `owner`: what an SSH login can do |
| Phone paired with a token | Bearer token | `read`, `control` |
| MCP client | Bearer token | `read`, `control`, `debug` |

**A bearer token with `control` is a shell.** Tokens have no access limit: they
can start full-access sessions and answer approvals, as before. Only devices can
be limited. Tokens can never hold `admin`; the token store refuses it and the MCP
server has no such tool.

## Pairing

- A code is 256 random bits, valid for five minutes and for one device. Only its
  hash is kept, in memory, so a restart ends every offer. At most five are open.
- The device proves it knows the code with an HMAC over the challenge. The secret
  itself is not sent. Proofs are compared in constant time, and five wrong ones
  end the code.
- Redeeming a code happens without yielding, so two devices cannot race for it.
- The device proves it holds the private key it registers. A key that was ever
  registered, including a revoked one, is refused.
- All failures give the same answer. Ten attempts a minute are allowed per
  address, and sixty in total.
- A code made by a device ends when that device is revoked.

Whoever sees the link in those five minutes can use it. The settings page shows
which device paired, and closing the page cancels an unused code.

## Later connections

The device signs both nonces, its id, and the fingerprint of the certificate the
connection was served with.

- **Replay**: the runtime's nonce is new for each connection and answered once.
- **Relay**: someone in the middle has another certificate. A pinning client stops
  there. If it did sign, the text would name the wrong certificate and fail.
- **Another runtime**: its certificate differs, so a signature made for one is
  useless at another.
- **Nothing to steal on the runtime**: it stores public keys only.

TLS must end at the runtime for the binding to mean anything, so `/device` is
refused behind a proxy that ends TLS and forwards plain HTTP.

## The key on an iPhone

The iOS app makes a separate key for each runtime in the Secure Enclave, which never
releases it. A device without one keeps the key in the app's keychain. Either way the
key is for that device only and is not restored from a backup, so a restored phone has
to pair again.

Any app can claim the `agentkeeper://` scheme, and any page can open such a link.
Another app that receives a link could use the code first, so prefer the camera or
pasting on a phone with untrusted apps. The iOS app never pairs from a link without
asking, and it undoes the pairing if the runtime reports another account or other limits
than the link showed.

## Transport

A runtime on a server never serves plain HTTP. If its settings ask for it, the
self-signed certificate is used instead. The one exception is a runtime the
desktop app started on the same computer, where the owner can still choose plain
HTTP for iOS builds that cannot pin. `/device` is refused there too.

The port is closed while no device, token, or open code could use it. Strangers
get 20 seconds, 64 KB, eight connections per address, and 64 in total. Requests
with an `Origin` header are refused, because no web page is a paired device.

### Through a relay

[A relay](../runtime/relay.md) is treated as part of the network: attacker 1 above may well run it.

- TLS ends at the runtime, so the relay sees addresses, times, and sizes, not content. A
  relay that answers for a runtime itself fails the certificate pin, and the signed
  challenge covers that certificate.
- Only `/device` is served. Bearer tokens, which could be replayed by whoever reads them
  once, never cross it.
- The address in the activity log and in the per-address limits is the relay's word. A
  dishonest relay can use up those limits or drop connections, which it could do anyway.
- The relay link lets its holder register runtimes, not reach them. It is kept with the
  runtime's other secrets, and only its domain is shown.
- A public name makes the runtime reachable for strangers who know that name. It has 128
  bits and is in the pairing link, but devices send it unencrypted when they connect, as
  any TLS client does, so it is not a secret.

## Limits on a device

Scopes choose the methods. Everything a device can call is listed in
`remote/device-methods.ts`; a method or event topic missing there does not exist
for it, or needs `admin`. That puts devices, secrets, runtime settings,
project-action trust, workflow approval, terminals, and git behind `admin`.

Scopes alone are not enough, because an agent with full access can edit the
runtime's own files. So a device without `admin` also has a **maximum access**:

| Level | Claude Code | Codex | Stands for |
| --- | --- | --- | --- |
| `read` | plan | read-only | Nothing changes |
| `ask` | manual, dontAsk | – | Every edit and command is asked about |
| `edit` | acceptEdits | workspace-write | Edits project files alone |
| `full` | auto, bypassPermissions | danger-full-access | No limit; needs `admin` |

A mode that is unknown, missing, or from another harness counts as `full`. So does
`edit` in a home folder, or in any folder holding AgentKeeper's or a harness's own
configuration.

The level follows the request through the runtime (`main/access-ceiling.ts`) and
is checked where the effect happens:

| Way around | What stops it |
| --- | --- |
| Start with more access, or with the harness default | Checked on the resolved mode, just before launch |
| Resume, steer, rerun, or continue a full session | Checked against the session's own mode |
| Queue a message, then wait for the owner to raise the session | The message keeps its level and stays held. The owner can send it on |
| Change the mode, or switch to a harness without that mode | Checked before anything is stopped or saved |
| Start or wake an agency | Refused: members run with full access and message each other |
| Drive a worker whose parent has full access | Counts as the parent's level, since its report becomes the parent's next turn |
| Have a limited agent start a worker | Workers inherit the mode; another harness needs an unrestricted parent |
| Have a limited agent run a project action | Needs approval in every mode below full, including Codex sandboxes |
| Put instructions in the prompt that names the session, or in a diff under review | No generated title for limited callers; the reviewer runs without tools |
| Approve a command | Refused. A device may allow single edits to ordinary files in the workspace, and nothing else |
| Give itself more | Only admin devices can pair, and none can grant more than it holds |

Edits to `.git`, harness and editor configuration, CI workflows, shell profiles,
and anything that resolves outside the workspace cannot be approved from a limited
device. Nor can an edit whose files the harness does not name, which includes ACP
harnesses and OpenCode.

### Another computer

The `owner` scope gives another desktop the connection that SSH gives it. After
signing in, its WebSocket is handed to the server behind the private socket, so it can
also set up delegation, forward ports, manage plugins, and turn on automatic workflow
runs.

**A stolen key gives full control of the account until it is revoked.** That is the
same as a stolen SSH key. These rules apply:

- Only the account itself, locally or over SSH, can create such a link. No device can,
  not even another computer.
- `admin` does not include it, and existing pairings gain nothing.
- The device is checked again on every call, and every call is in the activity log.
  Traffic inside a forwarded port is not; opening the port is.
- Revoking closes the connection and its forwarded ports at once.
- Running development migrations is refused.

Like an `admin` device, it can open a terminal, and from there do what the account can.

### Automatic workflow runs

They act with nobody present, so only the account owner's desktop can turn them on:
locally, over SSH, or paired as another computer. No phone or other device can, not even
one with `admin`: `workflows:configure` is not reachable through `runtime.call`, and no
MCP or bearer-token method leads to it. The owner's desktop approves one exact file, and any
change to it pauses the runs. Approving a waiting gate continues a run with the
owner's rights, so a device without full access may only reject.

This does not confine an `admin` or `owner` device, which can open a terminal, or an agent with
full access, which can write to the runtime's files.

## Revoking

The next request fails and open connections close at once with code 4403. The
device row stays, so the activity log can name it. Resetting app settings revokes
every device and token and discards the certificate.

Revoking does not undo what a device did. Sessions it started keep running,
messages it queued stay queued, and devices it paired stay paired (the list shows
who paired them). Automatic workflow runs that another computer turned on stay on, so
check them after revoking one you no longer trust. The activity log shows when it
changed them.

## Secrets

Clients may set credentials and never read them back: settings are returned with
credentials masked. Pairing codes and tokens match patterns the log filter masks.
The activity log records the method, device, result, and address, never
parameters. `db_query` refuses `remote_tokens` and `remote_devices`.

An admin device can still open a terminal and read a file. The masking keeps
credentials out of routine traffic; it does not confine an admin.

## Known limits

- **A limited session is as limited as its harness makes it.** Allow rules in the
  user's own Claude settings, and the `allowed-tools` of a custom command, still
  apply to a session a device starts.
- **Edits have later effects.** An approved change to `package.json` or a test runs
  when someone next builds. AgentKeeper asks before an agent does that in a limited
  session; it cannot ask when the owner does it by hand.
- **A raised session keeps its history.** If the owner gives a session more
  access, what a device wrote earlier is still in its context.
- **Reading is broad.** `read` shows every project and transcript.
- **Proxies.** Paired devices cannot connect through a proxy that ends TLS.
- **Relay keys.** One key serves every runtime on a relay, so removing one runtime means
  replacing the key for all.

## Tests

`access-ceiling.test.ts`, the access section of `agent-queue.test.ts`,
`remote/service.test.ts`, `remote/devices.test.ts`, and
`remote/device-server.test.ts` cover replay, relay, expiry, reuse, guessing,
escalation, and revocation. `node scripts/device-e2e.cjs` repeats the main cases
against a real headless runtime.
