# Offline sessions on iOS

The desktop owns full history. The phone keeps disposable snapshots for fast startup and offline reading. iOS may reclaim cached data.

## 1. Recent sessions

- Show the saved list immediately on launch or computer switch with the last successful sync time. Keep it on connection failure and refresh on reconnect.
- Display the entire online list. Save only the **25 most recently active sessions per paired computer**, falling back to start time. Limit initial prompts to short previews for untitled rows. Honor empty responses and successful deletions.
- Store atomic, protected files in iOS Caches scoped to the pairing. Treat missing or corrupt files as cache misses. Purge on forget, replacement or confirmed revocation. Reconcile removed sessions against the full authorized list.

## 2. Conversation reading

- Enable by default. Keep up to 50 recent visible messages as history loads or changes for the 20 most recently viewed conversations across computers. Preserve online pagination without prefetching archives.
- Save user and assistant text including code, compact activity summaries and attachment placeholders. Exclude image bytes, files, tool inputs and outputs, reasoning and raw event payloads.
- Cap encoded data at 2 MB per conversation and 50 MB total by default. Trim oldest messages first, handle oversized messages safely and evict least recently viewed conversations.
- Show cached content while fetching, then replace it with authoritative history without duplicates. Indicate partial history and missing offline content. Block live actions including approvals and deletion while offline. Allow drafts without automatic sends.

## 3. Storage controls and verification

- Show usage and allow disabling conversation caching, changing the budget, clearing conversations or clearing all session caches. Preserve drafts on every cache clear. Apply lower limits and opt-out immediately.
- Test ordering, limits, eviction, filtering, isolation, invalidation, corruption and draft preservation. Build and run iOS tests. Check cold start, offline reading, reconnect and online pagination where a paired runtime is available.
