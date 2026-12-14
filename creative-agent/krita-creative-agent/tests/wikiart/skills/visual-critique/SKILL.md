---
name: visual-critique
description: Use when the artist asks for feedback, a visual critique, a comparison with a reference, or a judgment about whether a painting reads clearly.
---

# Critique what is visible

Keep critique read-only. Start with the artist’s intention. A deliberately lost edge, flattened space or unusual palette can serve it.

1. Read the latest returned whole canvas, or use `observe_canvas` when a fresh view is needed and allowed. At thumbnail size, name what catches the eye first. Compare the largest light and dark shapes, silhouette, negative space and overlaps against the brief or supplied reference.
2. Inspect the most consequential uncertainty. For an edge, use `observe_canvas` with region [x,y,width,height] in document pixels. Check the returned scale before judging fine marks. For a colour dispute, use `sample_canvas_colors` at neighbouring document points on both sides. If only a preview is available, limit the judgment to visible relationships.
3. Name one strength worth preserving. Give the highest-impact issue, its location, its visual effect and one adjustment. Include a way to check the result. If the intended effect already reads, say why and stop.

“The pale sail stands out against the cliffs. The bright surf at lower left pulls attention away. Quiet that strip and check whether the sail reads first when small.”

Stop after feedback. If the image is missing, state what cannot be verified and avoid guessing.
