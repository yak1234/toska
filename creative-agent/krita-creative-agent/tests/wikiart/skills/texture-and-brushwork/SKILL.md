---
name: texture-and-brushwork
description: Use when an area looks airbrushed or mechanical, a material lacks grain, or the artist wants finer, broader or more directional brushwork.
---

# Texture and brushwork

Match the marks to the form. Preserve its average color and contour.

1. Use `observe_canvas` for the whole image and a crop at scale 1. Estimate stroke width, spacing and direction in document pixels. Use `sample_canvas_colors` for nearby lighter and darker variants of the same midtone.
2. Respect Paint only here and protected features. In an element step use `paint_recipe` only for explicitly requested hand painting. Otherwise follow the host’s scoped reference instructions if appropriate or stop. Respect typed stroke limits.
3. Choose an exact installed preset from `list_brushes`. If no bristle preset fits, try a pressure-sensitive basic brush. Use one named recipe per surface. Follow folds with `follow_form`, or use short horizontal strokes for ripples.

Example for a small cloth fold. Replace preset, bounds, sizes and palette from observation.

```json
{"name":"Fold grain","preset":"b) Basic-5 Size","region":[80,60,120,90],"inside_shape":{"box":[80,60,120,90]},"palette":["#847368","#948378"],"stroke_count":10,"size":[2,4],"length":[9,22],"opacity":[0.2,0.4],"direction":"follow_form","irregularity":0.65,"seed":37}
```

A box prompts shape detection. If detection fails, stop without widening scope. For a rectangular repaint use `region` alone as a hard clip and taper the transition inside the boundary.

Compare the crop and thumbnail. Check for rows, seams, color drift and spill. Reduce opacity or hide the new layer with `set_layer` if necessary. Stop once the marks read up close and the masses still match.
