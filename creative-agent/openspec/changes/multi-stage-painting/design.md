# Five-stage reference studies

## Artist workflow

In Agent mode with one goal reference, ask “Paint this in five stages with expressive brushwork.” Toska presents an editable plan. Start painting approves it. Keep accepts the current step and advances. The existing step controls allow a retry or skip. To make a single direct correction instead, ask “Refine shapes and edges across the whole painting in one move.”

## Routing

Separate how much of the canvas to cover from how many steps to take. Prefer explicit instructions, retain Luna for ambiguous requests and keep the existing clarification card. Only offer the fixed study for an explicit study request when a folder, active mask or open plan does not already govern the move. Fall back to ordinary planning for custom stage exclusions. Keep the region selection tool for local instructions.

## Plan and rendering

Build the study deterministically inside the single-image plan path. Reuse the existing reference underpainting, followed by four composition-wide steps. Store their stable IDs with the original request. The ID determines the role after an edit or retry. Typed draft feedback updates the objective. Artists can change individual steps on the plan card. Completion and undo use the existing step and move records. No additional painting service or custom document format is required.

After the ground, withhold the reference transfer tools and reject their execution. Supply the existing canvas and stage-specific visual criteria to the painter. Let it choose native brushes and recipes. A stage prompt is guidance, so a finished turn still needs visual inspection. The current application’s layer merging preference remains in effect.

## Review

Carry the artist request into visual review even when the panel sends a step title. Initialize review on the first stage that actually runs so skipping the ground preserves intent. Explicitly requested changes to brushwork may increase color distance. Keep measuring that distance and check identity and protected features independently. A request to restore fidelity takes precedence. Use the existing review thresholds and decision pipeline.

## Verification and rollout

Test direct and staged requests, approval, progression, negative examples, tool availability and review findings offline. Keep the running study on its pinned build. A separate Dev run must verify actual saved results, changes outside protected regions, stage recovery and trace coverage before installation. Compare equal references and painter settings across styles. Count empty and failed turns separately.

## Execution evidence and completion

The stage guides are bundled with the companion. The four refinement guides stay out of the manual skill menu. The underpainting reuses reference-transfer. A large-area brushwork request favors paint_recipe. Only an approved material stage relaxes the post-transfer restriction for generated recipes. This does not change the clip, protected areas or typed-stroke allowance.

The skill-execution event records the stage, mode, move number, recommended, injected, opened, applied, evidence and visually_verified arrays, recipe preference and completion verdict. The event contains no image bytes, file paths or artist prompt. The underlying decision uses the configured decision tracing path. Recommendations include promoted catalog descriptions. A read requires an explicit successful skill-file result. Application requires a supported operation after delivery. It is evidence of compatible behavior and cannot establish causality. Unmapped skills remain uncredited.

Luna checks the before and after views once per eligible Agent move. A visibility probability of at least 0.8 supports completion. At most 0.2 indicates insufficient change. In Guide mode this pauses automatic approval. In Evaluate mode the finding is informational. For a single qualifying skill, the same decision asks a second question about its specific effect. Both answers must reach 0.8 to grant visual credit. An ambiguous, warned or undone result receives no credit. Live QA must inspect subtle edits at full resolution because small changes can disappear in a reduced preview.

## Full-resolution guidance and stroke-only recovery

The native refine_map with soft enabled now returns mean positive goal-minus-canvas gradient magnitude and signed mean brightness difference in each cell. Subtracting the missing component from the original absolute edge difference gives the extra component. These measures flag regions for inspection. They cannot distinguish intentional abstraction from damage.

The painter sees at most three candidates. The initial thresholds are one gradient unit and a combined score above four for lost edges, one gradient unit for extra texture and four gray levels for light. Masked moves omit the full-canvas recommendations. The targeted tool rechecks the live map and respects the active mask. Cells intersecting protected bounds are excluded. It uses the fine brush geometry with a local edge mask independent of the global scaling factor. Stroke opacity tapers when the generated color offers little improvement over existing paint. No smoothing layer or automatic accent pass is added. The ordinary fine and finer history is independent.

An offline replay used the three highest qualifying cells on each of 20 saved composition captures from 15 references. The existing fine pass reduced mean missing contrast on three captures. Stroke-only recovery reduced it on all 20, with a median relative reduction of 41%. No pixels changed outside the masks. These results measure one signal on the development set. Live painting, artist preference and generalization remain untested.
