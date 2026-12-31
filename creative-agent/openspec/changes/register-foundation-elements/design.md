## Context
An approved composition becomes a reference. Its layout can contain planned objects and cannot describe the interior of a flattened source.

## Goals / Non-Goals
Locate visible instances on the resulting canvas. Identity tracking across poses, planned placements and continuous tracking of manual pixel changes are separate work.

## Decisions
Use the configured Finder through the existing Pi vision reader in one multi-object pass, avoiding a request per subject. Use only unguided painting pixels. Treat boxes as approximate, with unique position-qualified names, never layer ownership. Retain local edit records. Replace prior foundation observations with each completed foundation and restore them through the existing move undo path. Check canvas size before reuse.

## Risks / Trade-offs
One extra image request can add time and expense. Provide a setting and respect cancellation. Invalid or unavailable results must leave painting possible. A single pass can miss objects, so retain on-demand lookup. Validate with fixtures before live verification.

Use up to 32,768 output tokens for structured vision requests, bounded by the selected model. Ordinary folder notes retain their short allowance. Reject length-truncated replies before parsing.

## Move registration
Use completed transfer recipes and live new-layer bounds from the matching journal stage. Group native passes by a shared subject label before a spaced dash. Never infer layer ownership from overlap. Preserve separate layers for multiple subjects. Use source IDs and edited_from ancestry, approved placement depth for a matching source and footprint, or optional Finder estimates for observations. Omit uncertain depth. Keep earlier records for move undo. No database migration or historical inference.

Accept a relative depth estimate from finish_move only when the subject label matches a verified native contribution. Label estimates by origin. Do not request another model turn.
