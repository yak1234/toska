# Toska Native Perception

## Why

A canvas preview alone cannot reliably show which saved masks meet at an edge or whether a small repair changed the intended detail. Toska already tracks named features, image revisions and layer changes. Give the agent access to that evidence alongside the image.

## What Changes

- Extend a bound painting session's existing observation with optional point and named feature queries. Report only registered features. Keep ordinary observations unchanged.
- Follow with revision-scoped change bounds and aligned views of the whole picture, surrounding forms and local detail. Include the intended region even when there is no visible change.
- Invalidate old evidence on document and layer changes. Evaluate native outline and segmentation candidates in preview before allowing artists to adopt them.

## Capabilities

### New Capabilities

- `native-perception` supplies read-only spatial evidence from the active study document.

### Modified Capabilities

None.

## Impact

The initial change touches the painting tool schema, the plugin's observation handler and tests. It uses existing PyKrita bindings. No new model, service, C++ dependency or document format is required.

## Non-goals

Creative Direction owns artistic intent, review and automatic undo. Native Perception supplies measurements. Composition editing, changing protection, a second element registry and autonomous document changes are outside this proposal.
