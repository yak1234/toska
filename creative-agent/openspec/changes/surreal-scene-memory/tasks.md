## 1. SurrealDB replacement
- [x] 1.1 Pin native engine and SDK, remove GraphQLite, bundle notices and verify loading.
- [x] 1.2 Persist versioned scene documents and edges. Handle save, restore, legacy data, deletion and portable archives.
- [x] 1.3 Route scene queries through SurrealDB and verify graph parity, isolation and rollback.
- [x] 1.4 Document scope, run regression checks and validate the change.

## Verification of section 1 only

361 companion tests passed. Focused reruns passed with three additional cases covering migration and rollback, deletion and ownership, and portable archive round trips. The painter integration test confirmed the SurrealDB backend. Type checks, 10 packaging tests and an offscreen Qt license menu test passed. The unsigned Apple Silicon build 1d6240bc passed all 258 manifest checks and packaged native scene traversal. Intel coverage used a fixture. Both OpenSpec changes passed strict validation. No live painting, installation or publication. Distribution license compatibility remains unverified.

## 2. Local memory foundations
- [ ] 2.1 Verify graph, full-text and vector queries against the packaged embedded engine with networking disabled. Record supported operations and fallback behavior.
- [ ] 2.2 Define typed memory records with stable IDs, scope, evidence, confidence, move, revision and validity. Test isolation across profiles, projects and chats.
- [ ] 2.3 Index visible elements by bounds, depth, layer and source lineage. Test overlap, uncertain occlusion, transformed references and missing depth.

## 3. Automatic recall
- [ ] 3.1 Implement local text and alias matching combined with spatial and graph evidence. Return ambiguous candidates without silently choosing one.
- [ ] 3.2 Evaluate an offline embedding model for paraphrases. Verify licensing, package size, latency and retrieval benefit before enabling it. Exercise the no-model path.
- [ ] 3.3 Rank and budget evidence for each planning and painting decision, including unsaved changes. Keep locked instructions and explicit query_scene available.
- [ ] 3.4 Test recall beyond 32 elements and four moves, stale links, ranking ties and token limits. Record which evidence was selected and why in local diagnostics.

## 4. History and reusable guidance
- [ ] 4.1 Persist compact move outcomes, corrections, rejection reasons and supersession links alongside checkpoint publication. Test failed saves, retries, undo, redo and resume.
- [ ] 4.2 Retrieve relevant past attempts separately from current scene facts. Test that rejected AI artifacts and undone placements never become instructions.
- [ ] 4.3 Capture explicit preferences and successful techniques with evidence and scope. Add review, correction, promotion and deletion controls.
- [ ] 4.4 Test user-approved reuse across sessions and projects, conflicting instructions, revocation and isolation of artwork and private references.

## 5. Lifecycle and acceptance
- [ ] 5.1 Implement bounded retention, index rebuild, deletion and portable export/import. Test legacy chats, broken indexes, crash recovery and orphan cleanup.
- [ ] 5.2 Verify offline operation with network access denied, including missing embeddings. Confirm memory makes no remote calls or telemetry uploads.
- [ ] 5.3 Compare recall against the current context selection on fixed local doorway and unrelated scene fixtures. Report misses, false matches, context size, latency and storage growth.
- [ ] 5.4 Document local storage, privacy controls, fallback behavior and measured limits. Run regression checks and strict OpenSpec validation.

## 6. Agent integration
- [x] 6.1 Add a bounded search_scene tool and refresh local evidence in the per-request context hook. Keep guidance out of stored prompts and suppress memory tool telemetry.
- [x] 6.2 Update painting skills and loop guards for search, placement, source checks and correction workflows. Verify simulated tool calls.

## 7. Local conversation history
- [x] 7.1 Move chat records and ordered Pi transcripts into profile-local SurrealKV, verify content before publishing pointers, and retain image links, search, rollback and deletion.
- [x] 7.2 Test upgrades, empty installs, archive portability, corruption and profile isolation. Reject user records from release artifacts.
- [x] 7.3 Pre-stage and verify the artist's existing local history without invalidating the installed build. Run regression checks and inspect the public diff.
- [x] 7.4 Run the Studio integration file in a dedicated process so the existing per-test timeout does not cancel its aggregate database setup.

### Section 7 verification
Verified all local chat records and transcript entries against the read-only legacy index before and after reopening private SurrealKV storage. The installed app retains its original index until upgrade. No user data is part of the change. An interrupted upgrade rolled back and resumed. Fresh-profile isolation, archive portability and corruption tests passed. The isolated staged companion passed 1,551 tests plus all 262 Studio cases, with one optional SAM benchmark skipped. Type checks, 48 Python build and installer tests, strict validation and all 255 unsigned Apple Silicon manifest checks passed. This is the storage slice only. Agent integration and broader memory acceptance remain active.

## 8. Mac distribution
- [x] 8.1 Replace the npm build machine install name on the staged engine before signing. Check the staged install name and load the real engine.

## 9. Remove active SQLite storage
- [x] 9.1 Replace project metadata, search, transcript ordering, image ownership and variants with transactional local SurrealDB records. Verify read-only migration and clean installs.
- [x] 9.2 Move durable checkpoints, single-writer protection and duplicate suppression to SurrealDB. Test old checkpoints and interrupted work.
- [x] 9.3 Replace native journal writes and readers, including diagnostics and preview cleanup. Test receipt recovery and legacy reads.
- [x] 9.4 Replace archive writes and QA reads, keep old archives importable and verify portability.
- [x] 9.5 Validate signed packaging, migration on a copy, clean profiles and packaged Dev before release. Keep original records private.

### Section 9 verification
A private profile copy passed complete chat, entry and image comparisons before and after reopen. The original profile is untouched. Focused tests passed for turn interruption and duplicate suppression, read-only legacy migration, versioned archive round trips, search, image links and native receipt recovery. The signed companion passed 259 manifest checks including the isolated journal host. The full companion run passed 1,832 tests with one optional skip. Plugin and Qt checks passed. Packaged Dev matched stable and passed both saved circle checks. The assisted doorway run reopened with independent review controls. Filename and header checks on both fresh QA profiles found no SQLite databases.
