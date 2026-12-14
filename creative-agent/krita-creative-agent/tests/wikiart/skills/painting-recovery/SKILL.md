---
name: painting-recovery
description: Use when a painting action fails, a batch runs only partially, Luna undoes paint, or the returned canvas shows a new local defect.
---

# Recover from the last confirmed canvas

1. Read the action report and latest image together. Identify what ran, what survived and what remains uncertain. A warning alone does not mean paint was removed. If Luna undid a pass, trust the restored view. Never initiate undo without the artist’s request.
2. Respect Stop, the artist’s rejection and move limits. In quick mode stop after the painting call, even on partial success. Report the visible result and unresolved issue. Never replay the entire batch.
3. If further work is authorized, use `observe_canvas` after an ambiguous result or timeout. Confirm current layer IDs, protected features and document coordinates. If the view is unavailable or the target overlaps protected work that cannot be isolated, stop and explain.
4. For validation failure, correct the reported argument and resume only the missing work. For a visible defect, change the approach. For example, if a broad glaze obscured a rim and Luna removed it, keep the restored rim. Use `select` to isolate the adjacent shadow, sample intact neighbours with `sample_canvas_colors`, then use `paint_pass` on a new named layer with that selection and a preset from `list_brushes`.

Compare the returned image against the last good view. Check both the intended change and nearby forms. Stop recovery when resolved, or report the remaining damage if the correction fails. Never bypass a refusal.
