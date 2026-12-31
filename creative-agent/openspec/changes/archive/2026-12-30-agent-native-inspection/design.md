## Context

The Ask inspector already tiles an immutable canvas snapshot. Agent can paint during a move.

## Decisions

Bind each sweep to the observed document and revision. Discard outdated coverage after edits. Allow one final reminder per eligible move within existing limits. Keep explicit review-only requests read-only. Preserve local, guide and selection boundaries. Compare related forms in context and leave intentional differences alone.

## Risks

Large canvases may exhaust a turn budget. Report gaps and avoid repeated finish reminders.
