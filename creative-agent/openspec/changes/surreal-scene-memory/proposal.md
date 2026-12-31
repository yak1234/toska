## Why
The embedded scene store replaces the GraphQLite projection from scene-graph-relations. It persists the current registry, but automatic context currently includes only the last 32 visible records and four recent agent moves. Deeper lookup needs a unique name or alias. An earlier placement decision or a distant doorway can therefore be missing when the painter needs it.

## What Changes
- **Implemented in development, section 1.** Store the active registry and graph in SurrealKV, migrate old registries on save, support portable archives and ship the pinned native engine with notices. SQLite retains conversations, search, the operation journal and durable execution.
- **Proposed, sections 2–5.** Automatically recall relevant spatial and semantic evidence, past attempts and artist-approved techniques or preferences. Keep the current canvas authoritative. Preserve creative freedom and distinguish AI-generated suggestions from artist instructions.
- Run memory storage, indexing, ranking and recall on the device. Evaluate offline embeddings separately. No hosted Agent Memory service, remote embedding provider, cloud sync or new service account.

## Capabilities
### New Capabilities
- `surreal-scene-memory` — embedded scene persistence, traversal and local context selection for painting decisions.

## Impact
Companion storage, agent context, archive handling, preference controls, packaging, notices, tests and documentation. This extends the current SurrealDB change. The local memory requirement does not change the artist's selected painting model or make a remote painting model run offline.

Update the request hook, read-only tools, loop guards and painting skills to use the local scene store during planning, placement, editing and review.

Section 7 supersedes section 1 for conversations. Migrate each installation's own chat and transcript payloads to embedded SurrealDB. Ship migration code only. Keep binary media, ordered indexes, search and recovery local.

Include the relocatable macOS engine in the signed companion for release-toska-025.

Complete the move to embedded SurrealDB for all Toska-managed live persistence, including the chat index, image library, native pass journal and turn recovery. Preserve read-only compatibility with previous local profiles and archives.
