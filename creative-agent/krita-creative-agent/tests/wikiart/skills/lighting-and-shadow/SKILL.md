---
name: lighting-and-shadow
description: Use when a form looks flat, a highlight needs emphasis, a shadow lacks depth or detail, or cast shadows disagree with the lighting.
---

# Lighting and shadow

Preserve the existing light direction and the separation between lit and shaded planes.

1. Use `observe_canvas` at picture scale and on a crop. Locate the light from repeated highlights and cast shadows. With `sample_canvas_colors` record the lit plane, halftone, shadow, darkest contact and an untouched neighbor in document pixels.
2. Stay inside Paint only here and clear of protected features. Isolate one plane. If its outline is ambiguous, request `ask_for_selection` when available or stop.
3. Check `krita_capabilities`. Use `fill_region` on a new named layer at low opacity. If the desired mode is unavailable, use normal with a lighter or darker local sample.

| Problem | Adjustment |
|---|---|
| Weak highlight | Screen within its existing footprint, following the plane. |
| Blocked shadow | Lift the midtones only, keeping contact dark. |
| Floating object | Multiply a narrow contact shadow. Extend away from the light, softening the distant edge under diffuse light. |

Example for a warm glint. Adapt the ellipse and tint to the crop.

```json
{"name":"Glint","area":[{"shape":"ellipse","bounds":[128,94,11,4]}],"color":"#FFD69A","blend_mode":"screen","opacity":0.14}
```

Compare the crop and full view. Check for clipped whites, halos, lost grain and changes outside the target. Use `set_layer` to reduce opacity or hide the new layer if it harms the form. Stop once the plane reads clearly and the focal contrast still leads the eye.
