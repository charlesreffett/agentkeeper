# Machine linking for cross-machine delegation

**Status** — All three phases implemented. See the [operator guide](../runtime/running-a-server.md#delegation)
and [cross-machine delegation](../session-orchestration.md#cross-machine-delegation).
Reports and commits return through each parent.

## Goal

Let a session on one AgentKeeper runtime assign work to another runtime and
collect the result even when the desktop is disconnected. Keep the existing
parent and child session model. No global registry, permanent manager,
shared user account, or independent model catalog is required.

### Example

Alice uses her MacBook to open a session hosted by her Mac Mini.

```text
MacBook desktop ── existing desktop connection ──► Mac Mini runtime
                                                   │ parent session
                                                   │ authorized link
                                                   ▼
                                                 Linux runtime
                                                   child session
```

Only the Mini needs a link to Linux. The Mini owns the assignment. Linux
owns the child session, checkout, and harness login. The Mini collects the
report and any commits over the same link. Alice can close the laptop and
return later. The resulting checkout is on the Mini. To open a PR from the
MacBook's local checkout, Alice must also bring those changes to that runtime.

If the parent session instead runs **on the MacBook**, it can delegate directly
to Linux or to the Mini. For a MacBook → Mini → Linux chain, both hops require
separate links and the Mini's assignment must explicitly permit further
delegation. Each parent integrates its immediate child's results and returns
its own result one hop up. A sleeping MacBook delays final collection there.

## Phase 1 — Link two runtimes

A link grants a source runtime limited access to a destination. A → B allows
A to contact B and receive replies. B → A requires a separate grant. A → B
and B → C never give A access to C. Do not forward requests through B or
expose its peer list. Linking alone cannot start work or transfer files.

### Identity and storage

- Keep [one runtime per OS account and profile](../runtime/running-a-server.md#the-model).
  Alice and Bob on one server each use their own account, clones, and logins.
  Profiles within one account share OS permissions.
- Give each runtime a stable, persisted peer ID. Bind it to the authenticated
  pairing. Display account, host, and profile on both sides. Hostnames,
  addresses, desktop connection IDs, and the desktop's local runtime alias
  cannot authenticate a peer. Reject self-links and duplicate directional
  links, including SSH aliases. A changed identity requires fresh pairing.
- Store the outbound link on A and the inbound grant on B. Record link ID,
  peer ID, display name, direction, negotiated protocol version, allowed
  operations, project scope, and revocation state. A also stores connection
  addresses and a reference to its credential in runtime secret storage.
  Keep credentials out of renderer state, agent prompts, logs, and exports.

### Pairing and management

1. In **Settings → Connections → Delegation**, open the source runtime’s row and choose
   **Set Up Delegation**. Initially support two runtimes the desktop is connected
   to as owner. Show the destination account, profile, allowed projects,
   access, and direction. Offer reverse linking as a separate opt-in.
2. After confirmation, the desktop asks B for a short-lived, single-use
   invitation bound to A and the approved scope. Relay it to A through the
   existing owner connections. Never copy desktop SSH keys or owner tokens.
3. A connects directly to B and verifies identity, protocol, and grants.
   B consumes the invitation once. A persists the link after acknowledgement.
   Retry interrupted setup by checking the pairing ID. Expire incomplete
   grants and report each direction independently.
4. Show both inbound and outbound links, last successful contact, and current
   state. Distinguish offline, incompatible, and revoked from an empty list of
   available targets. Provide **Test connection** and **Revoke**.
5. B can revoke the grant immediately, close active peer connections, and
   reject reconnects. A can forget its credential locally. If B is offline,
   tell the user remote revocation is unconfirmed. Removing a desktop SSH
   connection does not revoke a runtime link. Show that distinction on removal.

### Transport

The desktop brokers pairing over owner connections. A dedicated HTTPS
listener handles peer calls independently of phone and MCP settings.
The source pins the destination certificate and signs a request bound to
the TLS connection. The destination checks the paired source identity,
link credential, protocol, and allowed method. Only handshake, health,
discovery, and unlink are supported. Peer credentials cannot authorize
desktop RPCs or grant access to a shell.

The source must reach the destination directly. Two successful desktop
SSH connections do not establish that route. See the
[runtime access model](../security/runtime-access.md).

### Acceptance tests

- Pair A → B, quit the desktop, restart both runtimes, and verify A can still
  query B's allowed capabilities. Verify B cannot initiate a call to A.
- Pair B → C. Verify A cannot enumerate C, target C through B, or initiate
  assignments using a discovery-only grant.
- Test different users on one host, two profiles, aliases, self-linking,
  expired and replayed invitations, identity changes, and version mismatch.
- Interrupt setup after B accepts. Retry without creating duplicate grants.
  Disconnect B, reconnect, then revoke during an active connection.
- Verify peer credentials cannot call owner methods or read unrelated
  projects, sessions, secrets, or account details. Existing desktop SSH,
  phone pairing, and local assignments must continue working unchanged.

## Phase 2 — Remote managed assignments

Implemented in [session orchestration](../session-orchestration.md#cross-machine-delegation).
The first version uses explicit project selection, cached discovery with live
validation on launch, full-access grants and at most two hops. Automatic clone
matching and restricted execution remain out of scope.

- Extend `delegation_capabilities` to return authorized targets and live
  harness and model availability from each destination's adapters. Resolve
  projects explicitly on B. Matching Git remotes can suggest a mapping.
- Extend `assign_sessions` with an optional destination. Omission stays local.
  Require a separate explicit grant for execution. Enforce the intersection
  of parent permissions, link scope, and destination policy. Reject unsupported
  restrictions and unavailable targets without silently changing machines.
  Project selection alone cannot confine a shell. Do not offer project-only
  execution unless the destination can enforce that boundary. Show the OS
  account affected before granting full execution access.
- Start with one hop and an existing destination clone at a verified commit.
  Use read-only tasks first. Add nested assignments only with explicit
  permission, a depth limit, and cycle detection.
- Persist the origin runtime, parent session, assignment key, and destination
  worker ID. Deduplicate retries across reconnects. Keep child chats grouped
  under the parent and label their machine. The parent collects results,
  handles follow-ups and cancellation, and resumes under existing user-priority
  rules. A disconnect is an unknown outcome. Reconcile before retrying.
- Keep results available until acknowledged. Revocation blocks further
  access. Expose any still-running worker to the destination owner for local
  cancellation. Never report a cancellation without confirmation.

## Phase 3 — Return code with the result

Implemented in [session orchestration](../session-orchestration.md#code). Transfers
need an existing clone that shares history, committed inputs, and an isolated
worktree. An execution grant covers them. Provisioning a repository and sending
uncommitted files remain out of scope.

A report can arrive before the code. Show transfer and integration separately
from worker completion.

1. Record the exact base commit. Send missing Git objects directly over the
   authorized link, initially between existing clones. Restrict transfer to
   approved history. A later option could provision a per-user repository
   cache after explicit approval of the history being shared.
2. Create an isolated destination worktree. Start with committed inputs.
   Later support an explicit snapshot of selected uncommitted files without
   moving the source branch or changing the index.
3. Return a Git bundle with the assignment ID, base, result commit, and check
   results. Verify prerequisites and import into assignment-specific refs.
   Preserve the original working directory. Retain results across interrupted
   transfers and acknowledge only after durable import.
4. Review and integrate in a separate worktree. Surface divergent history or
   conflicts for resolution. Recheck the integrated revision before publishing.
   Only the publishing runtime needs GitHub write access. Private dependencies,
   submodules, and Git LFS may need separate credentials.

Test a three-runtime chain, parallel conflicting changes, a dropped connection
after import but before acknowledgement, and a destination with no GitHub
credentials. Verify the originating user can review the complete diff locally
without any worker pushing a branch.
