## Architecture
Use a per-chat Pi Durable SQLite harness with one writer. The chat record selects the runtime for its lifetime. Absence of a runtime marker on an existing chat means legacy. A Dev switch selects the default for new chats. Changing that switch preserves all databases.
Use the existing credential and model registry. Keep canvas operations sequential. Bridge model and tool events to the current panel and preserve turn budgets, skill access, image limits, cancellation and usage reporting.
Store the approved objective, reference roles, plan revision, stage identities and acceptance separately from corrections. A move belongs to one stage. Save preview references and operation identifiers independently of the model transcript.

## Recovery
Open restored history without starting the scheduler. Present Resume, Inspect canvas and End run. Before starting any scheduler, wait or submission on interrupted work, require Resume, bind the saved document and verify identity, revision and permissions. Pause for a missing, edited or ambiguous target.
Commit intent before dispatch. Use stable submission IDs and native operation IDs. Read-only tools may be replayed. For paint or paid work reconcile committed receipts and pending effects first. Never repeat uncertain writes. Store completed stage evidence before advancing. Keep native Undo and protections authoritative.

## Rollout
Validate the packaged Node runtime and SQLite imports. Exercise a signed hidden Dev build, including crash injection. Keep the legacy runtime available for rollback and existing projects. Do not promote stable during the migration.
