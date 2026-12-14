---
name: layer-compositing
description: Use when shadows, reflected light or glazes must follow an existing form while its texture and silhouette stay visible.
---

# Build light over a flat

Use `observe_canvas` to find the base layer ID, light direction and protected features. Stay inside Paint only here. Preserve the artist’s layers and leave the brightest focal accent clear.

1. **Choose the base.** For a new flat, use `fill_region` with `clip_base: true` so later clipped layers follow edits. On an existing ordinary layer, `clip_to` captures its current alpha. A fully opaque background gives no silhouette protection. Use a verified selection there.
2. **Separate light from shadow.** Use `select` to save just the turning plane. Sample nearby shadows with `sample_canvas_colors`. For a coat fold, replace the example ID, selection and colour with the observed values.

```json
{"tool":"fill_region","arguments":{"name":"Coat fold shadow","selection":"Fold","clip_to":"coat-id","color":"#64586F","blend_mode":"multiply","opacity":0.28}}
```

3. Add a separate low-opacity `screen` fill only where reflected light reaches the cloth. Check available modes with `krita_capabilities`. If clipping is unavailable, intersect the fold with the coat silhouette in `select` and use that saved selection on a new layer.

## Check the result

Compare the returned image with the original. If folds flatten or lights wash out, lower `opacity` via `set_layer` on the new layer. If paint spills, hide that layer and correct the selection. Stop when the turn reads at canvas scale and the backdrop and weave remain intact.
