# Composer message queue — delivery semantics per harness

Plan: c391d1b1-55e5-44af-8aca-4c82f5628c38 (step 1 findings). Verified 2026-12-10
against claude-agent-sdk 0.3.214 and codex-cli 0.175.0.

## Claude Code (Agent SDK, streaming input)

Probed live with a standalone script driving `query()` with an async-iterable
prompt: start a turn that runs `sleep 12`, push two more messages at t=5s and
t=6s.

- **When consumed:** the SDK pulls a pushed message off our iterable
  immediately and writes it to the CLI's stdin. The CLI holds it in its own
  command queue (`command_lifecycle` `state: "queued"`, `command_uuid` = the
  `uuid` we stamped on the message) and injects it at the **next step of the
  current turn** — right after the running tool's result. `state: "started"`
  fires at that point. Two messages queued during the same step are coalesced
  into one model request. So Claude steers mid-turn; it never waits for the
  turn to end.
- **Our `AsyncQueue.onDequeue` is not a delivery signal for Claude** — it fires
  on push. The delivery signal is `command_lifecycle` `started` for our uuid.
  It is emitted without `--replay-user-messages`, so no extra flag (replay
  would also echo user messages into the stream and duplicate them).
- **Withdraw:** `Query.cancelAsyncMessage(uuid)` (present in sdk.mjs, not in
  the d.ts) returns `true` and emits `state: "cancelled"` while the message is
  still queued; `false` once started. Edit = cancel + push a replacement with a
  fresh uuid.
- **Interrupt:** `interrupt()` returns `{ still_queued: [uuids] }` and the CLI
  immediately runs them as the next turn. AgentKeeper's `interruptSession`
  closes input and aborts the process, so anything not yet started dies with
  the CLI. Main must keep its own copy.

## Codex (`codex exec`, one process per turn)

- **When consumed:** `runSession` reads the next message from the queue only
  after the current exec process exits and its `result` is yielded. Strictly
  **next turn**; one queued message = one turn. `codex exec` has no stdin
  channel mid-run (stdin is closed right after spawn).
- **Withdraw:** trivially, while still in our `AsyncQueue` buffer.
- **Interrupt:** abort kills the process; `input.close()` ends the loop, and
  buffered messages are lost unless main keeps them.

## ACP (Cursor, Grok) and OpenCode

Code-confirmed (same shape as Codex): `acp.ts` awaits `session/prompt`
completion and only then calls `nextPromptForTurn`; `opencode.ts` reads
`nextParts` after `session.idle`. Both **next turn**, withdrawable while
buffered, lost on interrupt unless main keeps them. (OpenCode's server can
accept a prompt while busy, but our adapter doesn't use it.)

## Decisions

- **One action, not two.** A message sent while a run is in progress is always
  "queued"; where it lands is decided by the harness, and the row label says
  which: Claude → "Claude will see this at its next step"; everyone else →
  "Sends after this turn". No separate "steer now" button — no next-turn
  harness can steer, and for Claude holding a message back until turn end
  would just be a worse version of what the CLI already does.
- Capability `inputDelivery: 'next-step' | 'next-turn'` on the harness drives
  the label and the delivery-tracking strategy.
- Main owns the queue (id per message, persisted in SQLite). Delivered =
  `command_lifecycle started` (Claude) or `AsyncQueue` dequeue (others). The
  transcript gets the user message only on delivery.
- **Interrupt keeps the queue (q1).** Undelivered messages stay as *held*
  rows; they are not sent automatically. They go out ahead of the next message
  you send, or immediately via "Send now". Same after an app restart.
