## Context
A chat checkpoint and a database transaction cannot commit atomically across two engines.

## Decisions
Commit a chat-scoped immutable scene revision first. Only then publish its identifier with the SQLite chat checkpoint. Retire superseded data after commit. Keep file exports self-contained. Validate the active registry on load and avoid trusting paths or queries from archives. Use SurrealQL with bound values and fixed relationship structure. Preserve a bounded local lookup for transient state.

## Risks
A process crash can leave orphaned data. Protect prior checkpoints and fail closed on missing scenes. Leave the Krita Python journal and Pi execution recovery intact. Verify native packaging and notices before distribution.

## Proposed local recall, sections 2–5

The existing store retires old scene revisions. It does not provide historical recall. New work will retain small evidence records independently of disposable snapshots. Do not reconstruct missing history for legacy chats. No hosted memory APIs or background downloads. Treat local engine capabilities and model availability as things to verify in the packaged build.

### Evidence and lifetime
- Spatial records refer to stable element IDs, canvas coordinates, layer IDs, reference transforms and relative depth with confidence. Overlap alone cannot establish which object is in front. Current visible state overrides stale locations.
- Semantic retrieval starts with normalized words, aliases, source links and bounded graph traversal. Evaluate vector similarity using only locally available, licensed weights. Version any embedding index by model and rebuild locally. Missing weights or index failures leave text and graph recall usable.
- Episodic records link a request, outcome, correction and superseded evidence to a move. Stage events with an idempotent revision key. Expose only published history. Undo invalidates current claims from that move while preserving the reason for a correction. Keep SQLite authoritative for undo and execution.
- Procedural records describe a technique and the evidence it helped, or an explicit preference and its scope. Keep inferred suggestions separate from approved guidance. Default to the current chat. Allow deliberate promotion to project or artist scope without copying scene records, images or private paths. Current instructions take priority.

### Selection and privacy
Before planning or painting, use the current request, active step, canvas and related layers to gather candidates. Filter scope and validity before ranking. Prefer exact identifiers and direct evidence, then combine text, spatial relevance, graph distance, confidence and recency. Deduplicate by stable ID. Apply deterministic tie breaks and explicit record and token budgets. Preserve locked requirements outside the recall budget. Return concise evidence with source IDs and uncertainty. Preserve query_scene for inspection.

Keep retrieval diagnostics on device. Do not send the memory store, indexes or search traces to a provider. Selected context can enter an existing painting model prompt under the artist's configured provider settings. Explain this boundary in the UI before enabling cross-project reuse. Delete derived entries when their source is forgotten. Keep explicitly saved preferences independently editable. Bound retained history by count and bytes without deleting active evidence or undo data. Export only authorized chat records, rebuild indexes locally and exclude unrelated preferences.

### Acceptance evidence
Use offline fixtures with expected subject IDs and forbidden matches. For the doorway scene, place the requested entrance outside the recent window. Include the man, a second woman, distinct architectural details, the original stock image and an explicitly rejected AI artifact. Compare with current selection under an equal context budget. Require recovery of the relevant source, neighboring figure, depth evidence when available and artist direction without importing the rejected detail as a goal. Repeat on an unrelated scene and a separate project. Reject any scope leak, stale current fact or network dependency. Record resource costs and establish limits before enabling optional vector retrieval. Retrieval results alone do not demonstrate better finished paintings.

## Local conversation history
Use a separate embedded history database. Store immutable documents keyed by the digest of their identity and exact serialized content. Verify them before publishing compact pointers in the existing SQLite transaction. The synchronous Pi adapter communicates with a dedicated database worker. Reclaim unpublished documents under the index writer lock. Keep portable archives expanded and reject application data in distribution staging. An older installed app may continue writing its original SQLite file until the upgraded app performs its own transactional cutover.

## Mac packaging
Rewrite the copied Mach-O engine identifier to @rpath before signing and hashing. Leave the installed npm dependency intact.

## Retiring SQLite
Use the existing local worker for synchronous Pi operations. Publish the catalog only after legacy data is verified. Store image bytes separately from metadata for bounded startup memory. Keep chat-specific durable state and the native journal isolated so the two processes do not open a shared writable engine. Use portable versioned exports. Preserve original legacy files as recovery inputs and never import an unrelated profile.
