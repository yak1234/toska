# Default to native views for explicit canvas inspection

## Why

Artists asking to inspect a painting should be able to review details across the canvas without naming each region or configuring a view size. In one matched live Ask comparison, both routes found both missing details. The native sweep used two tool calls versus eleven. This follows the explicit review work in `adaptive-canvas-inspection`. The separate automatic painting review remains outside this change.

## What Changes

- Recognize explicit whole-canvas inspection requests in Ask by default.
- Supply an overview and bounded batches of overlapping native crops, with locations and coverage.
- Reject stale evidence and disclose unfinished views.

## Capabilities

### New Capabilities

- `explicit-canvas-inspection` — Read-only native inspection for an attached canvas.

### Modified Capabilities

None.

## Impact

Uses existing plugin projection reads and the active vision model. Large documents can require several turns. No new setting, provider, plugin command or painting behavior.
