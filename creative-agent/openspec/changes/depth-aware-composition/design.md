## Context
A flattened foundation gives image-space evidence, with no measured camera or world coordinates. Each appearance needs a distinct position even when several refer to one character.

## Goals / Non-Goals
Represent depth in image space. Use normalized coordinates, a support point, aspect-preserving fit, relative plane order and optional horizon calibration for comparable upright subjects on one plane. Avoid claiming metric reconstruction or automatic pose generation.

## Decisions
Keep the legacy rectangle format and validate additional per-appearance geometry. The first source is the environment and occurs once. Require full source coverage, bounded expansion and unique occurrence labels on repeats. Preserve back-to-front order, including compositing transparent silhouettes, and reject invalid geometry. A fitted subject rests at its support point. Keep scene instructions alongside the approved composition. A model-edited image can diverge from provisional geometry.

## Risks / Trade-offs
A single vanishing horizon is wrong on stairs or different floors. Only apply calibrated scaling when explicitly supplied. Existing background furniture may need a separate occlusion mask. Preserve ordinary previews on invalid answers. No automatic synthesis of absent characters, no inference of ownership from boxes.

For a pair of repeated subjects, let the planner specify a horizontal overlap fraction of the narrower box. Keep the pair midpoint where possible, preserve left/right order and clamp the pair inside the frame. Use shared floor calibration only when requested by the planner. Silhouette contact depends on transparent margins.

Use up to 32,768 output tokens for structured vision requests, bounded by the selected model. Ordinary folder notes retain their short allowance. Reject length-truncated replies before parsing.

Accept an optional shared floor box on the same 0–1000 grid as Finder. For a repeated pair with explicit heights and overlap, translate the pair vertically together by the minimum distance needed to fit both feet inside the floor. Leave calibrated elevations, stairs and unrelated layouts alone.

## Local floor support
Use the existing ONNX Runtime in a short-lived child process. Estimate the transition from receding floor to a flatter surface in vertical depth profiles at the feet. Check neighboring columns for agreement. Only shift a group or individual downward when the support evidence agrees and the shift stays in frame. Preserve scale, overlap, and intended depth order. Relative depth cannot determine a floor by itself. Require planner evidence for a shared floor and fall back on absent or ambiguous evidence.
