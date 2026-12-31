## 1. Scene graph
- [x] 1.1 Validate Finder and painter links, persist versioned evidence and project registry facts.
- [x] 1.2 Implement parameterized GraphQLite lookup and equivalent bounded fallback.
- [x] 1.3 Expose read-only scene queries and verify chat persistence, stale links, isolation and Undo.
- [x] 1.4 Package pinned macOS binaries with license, verify native parity, document and validate.

## Verification
339 companion and 10 packaging tests passed, plus type checking. The simulated painter supplied FACING at finish_move. The relationship persisted through SQLite and was available through query_scene. Native and portable queries agreed in the fixture suite, including two-hop traversal and hostile labels. The final Apple Silicon build aaa1bf86 passed staged import and manifest checks. Its verified GraphQLite 1.1.0 library loaded with Node 22.23.2 and passed the graph suite. Intel packaging was tested with a fixture only. No live painting, signed distribution, install or publication was performed.

## 2. Backend replacement
- [x] 2.1 Reconcile the current graph query contract with surreal-scene-memory. Keep the original test history above.
