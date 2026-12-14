---
name: non-destructive-editing
description: Use when a colour correction, blur or paper removal must preserve the original paint and remain reversible.
---

# Preserve the source

Start with `observe_canvas`. Identify layer ownership, visibility, protected features and the smallest area needing correction. Save the area with `select` inside Paint only here. Keep the original view for comparison.

## Choose a reversible edit

- **Agent move.** Use `apply_filter` only with `mode` set to `copy` on your own paint layer. Filtering creates an edited copy and hides the original. Never filter an artist layer directly.
- **Where masks are allowed.** Use `mode` set to `mask` for an editable filter on your layer. For an artist source, use `clone_layer` first and target the clone. An opaque source underneath can still show through transparent areas.
- **No suitable target.** For tinting, use a low-opacity `fill_region` on a new layer within the selection. If transparency is required and the source cannot be isolated safely, stop and report that limitation.

Check `krita_capabilities` for the filter and settings. To lift white paper from your ink layer, substitute its ID and the verified selection below.

```json
{"tool":"apply_filter","arguments":{"target":"ink-id","filter":"colortoalpha","config":{"targetcolor":"#FFFFFF","threshold":28},"mode":"copy","selection":"Paper"}}
```

## Check the result

Inspect a crop containing pale marks and an untouched margin. If strokes weaken, stop and flag the pass for rejection before trying a smaller threshold. Avoid filtering an already weakened result. Stop when the paper clears and fine strokes survive.
