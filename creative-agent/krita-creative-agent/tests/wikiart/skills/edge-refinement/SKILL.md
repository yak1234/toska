---
name: edge-refinement
description: Use when a pasted edge, halo, broken silhouette or hard seam distracts from a painting’s focal point.
---

# Refine one edge

Use `observe_canvas` for the whole painting, then a `region` crop straddling the defect. Check `scale` for actual pixels. Decide which edges should stay sharp. A roof against mist can have a crisp contact even when the sky is soft.

## Match the repair to the defect

- **Bright fringe on a new layer.** Hide the offending agent layer with `set_layer` if available. Rebuild its selection with less tolerance or a slight shrink. Excess feather spreads the halo.
- **Hard seam in continuous texture.** Use `select` around the seam, overlapping clean texture on both sides. Feather a few pixels and subtract the roof. Check `open_edges` for accidental cuts. Respect protected features and Paint only here. Never bridge two different materials.
- **Lost contour.** Preserve the sharp side. If hand painting is requested and offered, sample its colour with `sample_canvas_colors` and restore only the missing segment on a new layer.

For a saved sky seam with bounds at most 512 × 512 pixels, use `smart_patch` when offered.

```json
{"tool":"smart_patch","arguments":{"name":"Mist repair","selection":"Sky seam","options":{"accuracy":65}}}
```

If unavailable, use a low-opacity gradient with `fill_region` between sampled colours on a new layer inside the selection for smooth mist. Skip this fallback on textured paint.

Compare the same crop and the full canvas. Stop when the seam disappears at viewing size and the roof stays sharp. If texture repeats or crosses the contour, stop and flag the repair for rejection.
