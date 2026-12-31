## 1. Local inference
- [x] 1.1 Add pinned model and runtime setup, consent and offline lifecycle with no fallback.
- [x] 1.2 Compare registered regions and source evidence, cache by content, and test missing, unchanged and stale inputs.
## 2. Agent
- [x] 2.1 Connect before and after captures to Agent moves and pass relevant evidence into the next painting request. Verify persistence and Undo behavior.
- [x] 2.2 Update painting guidance and installation documentation. Verify offline scoring and strict validation.

## Verification
The offline Node runner identified both switched chair sources in the saved Bedroom fixture. A simulated bridge passed the two complete frames through the Agent capture and comparison hooks with the real pinned local model. Both competing IDs survived database reopen. The context test also checked that undone evidence disappears and the original message is unchanged. Type checks and eight progress and model tests passed. The Apple Silicon development companion started successfully and 257 manifest checks passed. Used cached verified files for setup. No live Krita painting, fresh remote model download, signed distribution or release. Keep active until merged.
