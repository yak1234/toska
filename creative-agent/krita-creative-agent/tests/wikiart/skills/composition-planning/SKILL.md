---
name: composition-planning
description: Use when a scene needs a layout, a focal point competes with surrounding shapes, or the artist requests composition advice.
---

# Compose the large shapes

1. Use `observe_canvas` for document dimensions, existing marks and protected features. Preserve the artist’s crop, mood, placement and deliberate empty space. For advice alone, describe the proposed arrangement and stop. For one move, decide silently and proceed without requesting plan approval.
2. In document pixels, locate the main silhouette and its surrounding gaps. Mark the horizon if relevant, the light direction and which forms overlap. Group the scene into light, midtone and dark masses. Reserve the strongest intended contrast for the focal point. Check that edges clearly overlap or separate.
3. For example, on a 1200 × 800 harbour scene, set the horizon at y=320. Let the dark mast cross the pale sky at x=760. Leave open water ahead of the bow and keep the far shore quieter than the boat.
4. For native painting, use the offered `paint_batch` actions back to front. Lay broad fields with `fill_region` inside confirmed selections, then draw silhouettes with `paint_contours`. If batching is unavailable, choose the single offered operation that best establishes the requested shape. Keep within the current move and preserve protected areas.

Judge the returned whole image at thumbnail size. Does the subject read before its details? In quick mode stop after the painting call. Otherwise finish the assigned subject within the host’s limits.
