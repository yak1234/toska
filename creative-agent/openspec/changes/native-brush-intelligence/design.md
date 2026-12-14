## Brush calibration
Run the Dev-only swatch script with an empty session. It measures horizontal strokes on white at fourteen sizes, three pressures and three speeds. The lookup estimates span, ink and separation of bristles. The planner uses nominal pressure 0.7 to estimate a useful range. It limits size by local feature spacing and region dimensions. Artist size instructions take precedence. Unmeasured presets use geometry alone.

## Stroke generation
Use local colour and alpha gradients to orient large ground strokes and narrow them at contours. Preserve reference mapping, masks, original job layout and stroke budget. For material gestures use pressure, tilt, rotation, speed and elapsed time. Material profiles vary movement. Dry marks and depletion modulate pen input. Wet pickup samples the existing canvas at the start of each stroke. Each native curve carries one colour, so this approximates wet paint without simulating fluid motion. The canvas snapshot is fixed for that recipe.

## Inspection
The reference direction field supplies orientation, spacing and local texture when available. A read-only native sample compares one aligned tile of up to 512 × 512 pixels, intersected with the requested region. Its counts are evidence about that sample. It may miss a change elsewhere. No aggregate brush score or pixel count accepts a stage or authorizes retries. Explicit review, stop and protection controls remain in charge. Edge and final stages with missing boundaries default to one targeted recovery round when the painter requests refinement.
