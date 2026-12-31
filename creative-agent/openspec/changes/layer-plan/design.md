## Context
The registry contains both Finder observations and painted edits. The pass journal already records actual layer ownership, merge history and review guards.

## Goals / Non-Goals
Keep the first painted foundation recoverable. Permit independent review of a named occurrence and later edits. No extraction of flattened pixels, duplicate documents, destructive rollback or automatic republishing.

## Decisions
Keep the native move identifier. Add metadata at acceptance, after merges, using actual journal identifiers. Name safe groups without moving layers. Aggregate occurrences by a qualified name, distinct from the shared character. Use the native review transaction to toggle visibility. Remember only layers that were showing, so restoration preserves hidden work. Refuse overlapping comparisons or a changed dependency. No repeated per-stroke snapshots.

## Risks / Trade-offs
Artist changes and shared layers can prevent clean comparisons. Decline unsafe actions and preserve the existing layer stack. Large layer reads require measurement before release. A stock file and its painted adaptation can differ.
