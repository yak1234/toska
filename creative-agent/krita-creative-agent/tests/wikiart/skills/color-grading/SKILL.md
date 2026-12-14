---
name: color-grading
description: Use when a painting needs color grading, a warmer or cooler palette, a quieter accent, or a local hue shift that preserves value.
---

# Color grading

Judge a color against its neighbors. A single competing accent can make the whole palette feel wrong.

1. Use `observe_canvas` for the whole picture and a crop. With `sample_canvas_colors`, record document-pixel points in the target, its light and dark variations, the main accent and just outside the boundary.
2. Respect Paint only here and protected features. For a local change, trace the target inside its contour. Never select every similar color. If the boundary is uncertain, use `ask_for_selection` when available or stop.
3. Check `krita_capabilities` for blend modes. On a new layer, glaze with `fill_region`. For a tint use a nearby hue at similar value. To halve saturation try a neutral at half opacity in color mode. If unavailable, try a weaker normal glaze with a neutral matched to the local value. For a whole-picture grade, judge lights and shadows separately.

Example for a small red accent. Replace coordinates with the observed outline.

```json
{"name":"Quiet red","area":[{"shape":"polygon","points":[[56,32],[70,34],[66,46],[54,40]]}],"color":"#888888","blend_mode":"color","opacity":0.5}
```

Compare the same samples and crop. Check hue, brightness, texture and neighboring colors. Half opacity is an estimate. If the accent turns gray or loses modeling, lower the new layer’s opacity with `set_layer`. Hide it if the boundary leaks. Stop when the intended color relationship reads at thumbnail size and untouched passages still match.
