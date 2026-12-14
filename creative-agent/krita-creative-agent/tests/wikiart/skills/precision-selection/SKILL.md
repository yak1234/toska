---
name: precision-selection
description: Use when a local change must follow a silhouette, exclude a foreground detail or stay inside a narrow opening.
---

# Isolate a form

Use `observe_canvas` to identify the boundary, protected features and document dimensions. Work inside Paint only here. For a named part without that area, use `ask_for_selection` when offered and wait for confirmation. Never guess a feature name.

## Choose the boundary

- Prefer registered features or a known layer’s alpha (`layer_id`). For a sky with a moon, if both features are listed, pass these arguments to the indicated tool.

```json
{"tool":"select","arguments":{"name":"Sky gap","steps":[{"feature":"Sky"},{"feature":"Moon","mode":"subtract"}]}}
```

- For a connected patch, use a `seed` inside it in document pixels with `tolerance` around 24 and tight `bounds` [x,y,width,height]. In an element step, skip colour selection unless explicitly requested. If the paint matches a neighbouring form, use a saved outline instead.
- For soft transitions, feather the first step a few pixels before subtracting the protected shape. Keep sharp contacts crisp.

## Check before painting

Read `bounds`, `selected_pixels` and `open_edges`. A cut across continuous paint needs a wider outline or feather within scope. On leakage, narrow the bounds or lower tolerance. Never paint a test fill. Stop once coverage fits and pass the saved name as `selection`. If the boundary remains uncertain, stop for an artist outline.
