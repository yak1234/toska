## 1. Depth-aware placement
- [x] 1.1 Validate named appearances, support, perspective and rendering order. Preserve rectangle layouts.
- [x] 1.2 Retain source lineage and directions through preview and approval.
- [x] 1.3 Verify cancellation, fallback and review controls.
- [ ] 1.4 Check live painting and contact on a disposable document before release.
- [x] 1.5 Give the planner source geometry, requested overlap and optional shared floor estimates.
- [x] 1.6 Verify structured layout budgets and truncation handling.

## 2. Local floor support
- [x] 2.1 Compare frozen placement plans with and without local depth on a blank, an in-progress painting and completed art.
- [x] 2.2 Estimate connected floor support and check one or more upright subjects on a common floor. Test weak evidence, mismatched geometry and unchanged layouts.
- [x] 2.3 Integrate opt-in, verified model download and isolated inference with cancellation and fail-safe preview rendering.
- [x] 2.4 Verify source and bundled behavior, settings, regression tests and documentation.

## Verification scope
With fixed visual plans, both the source and bundled worker placed the two pairs on the visible foreground floor. At 1200 × 799 the groups moved down 40 and 76 pixels. Core ML and ONNX yielded identical rendered pixels. Blank input produced no adjustment. Separate synthetic cases cover single and distinct subjects, weak evidence, frame bounds, cancellation and unavailable depth.

The two chooser previews at 1536 × 1023 round-tripped through Toska Dev without pixel differences. The settings panel was checked offscreen. Task 1.4 remains open for an end-to-end painting move with the newly packaged companion, native controls and undo before release.
