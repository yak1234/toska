## 1. Foundation
- [x] Pin compatible packages and verify SQLite on packaged Node.
- [x] Implement isolated storage, runtime selection, single writer and durable submission deduplication.
- [x] Run new Dev conversations, plans and ordinary edit turns as durable tasks with Pi Coding Agent handling the model stream.
- [ ] Move helper workers and individual model and tool execution into durable tasks.
## 2. Painting and recovery
- [ ] Persist stage checkpoints, preview paths, reference roles, composition and folder progress.
- [ ] Reconcile native and paid operation receipts across interruption.
- [x] Restore paused and require inspection of saved paintings and explicit Resume in Qt.
- [ ] Add a dedicated End run action and resume interrupted workflows from a verified boundary.
## 3. Decisions
- [x] Isolate local corrections from the approved objective and supply cumulative stage evidence.
- [x] Classify service failures in traces without recording secrets or raw errors.
## 4. Verification
- [ ] Exercise restart, duplicate submissions, interrupted tool calls, cancellation and legacy compatibility offline.
- [ ] Verify signed Dev packaging, rollback and the Resume controls.
- [ ] Review a portrait, landscape, architecture study, multi-asset composition and folder run in Dev.


## Dev verification notes
The SQLite tests kill a separate process during a turn and verify that reopening cannot replay its work. The offline five-stage conversation passed on both runtimes. The first signed Dev test rolled back when Chord imported SQLite before the companion warning handler. Release validation now checks stderr as the panel does.
