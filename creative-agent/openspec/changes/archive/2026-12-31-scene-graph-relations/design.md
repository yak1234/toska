## Context
The SQLite checkpoint selects the authoritative SurrealDB scene revision. Native layer receipts determine ownership. See surreal-scene-memory for storage and Undo.

## Goals / Non-Goals
Support bounded local neighborhood queries. Graph facts do not authorize painting, deleting or moving layers. No arbitrary query text, server, historical backfill or extra image requests.

## Decisions
Store optional semantic links with the observed move. Resolve exact unique names and aliases to versioned endpoints. Drop stale, ambiguous or malformed links. Only the host derives asset and layer links. Use fixed SurrealQL with bound data and chat-scoped record IDs. Reuse the same bounded projection for transient traversal. Pin native engine packages in the lockfile.

## Risks / Trade-offs
Rebuilding costs time so bound the graph and traversal. Keep estimates labeled. Old chats work with available records. Missing persisted revisions must report an error instead of silently dropping subjects.
