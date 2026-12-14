---
name: study-lighting
description: Recover the direction and relative strength of light in a painted study.
disable-model-invocation: true
---

# Restore the light pattern

Compare the brightest plane, nearby half tone and deepest contact shadow with the goal. Find the local contrast that best explains the light direction.

For a value shift on opaque paint use relight_region. Choose a tight box, add inside_shape for a silhouette, and start with amount 0.25 for light or -0.25 for shadow. Feather the transition. Check that texture survives on the new light layer.

For a missing pool of broken light across a broad surface, prefer procedural paint_recipe at low opacity where permitted. Keep sparse typed marks for individual details. For small lost highlights or contact shadows use paint_accents with lights or darks in a tight box or selection. Keep protected regions clear and preserve reflected colour in shadows.

Check the returned preview at picture scale. The focal light should still lead the eye. Inspect the patch for clipped whites, blocked shadows or a glow crossing the silhouette.
