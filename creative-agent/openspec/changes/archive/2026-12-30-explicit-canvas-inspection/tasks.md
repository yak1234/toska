## 1. Default inspection in Ask

- [x] 1.1 Isolate the explicit sweep and scope it to whole-canvas inspection requests in Ask.
- [x] 1.2 Verify bounded native coverage, acknowledgement, interruption, stale views, opt-out and ordinary chat behavior.
- [x] 1.3 Document the default, costs and incomplete results.

## 2. Release verification

- [x] 2.1 Verify the default request in Toska Dev on a disposable copy and record the result.
- [x] 2.2 Validate the change, inspect the release diff and run the companion checks before publication.

On the 3,600 × 960 synthetic bookshelf in Toska Dev, “Inspect the painting” followed by a request to identify unfinished details triggered inspection with no settings change. The painter assessed four of four views in two calls and located both undecorated spines. Pixel and layer identity and Redo were preserved. Companion tests and typecheck, plugin tests, panel scripts and new-install defaults passed.
