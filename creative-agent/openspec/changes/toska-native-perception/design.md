# Native Perception design

## Context

The document stores named masks. The companion also records painted elements, and a vision model can suggest objects. Only registered document masks answer the first two queries. A hit describes the saved mask, which may have drifted from the visible subject after a layer transform.

## Decisions

### Inspect with the existing observation

A bound session can send `observe_canvas({inspect: {point: [x, y]}})` or `observe_canvas({inspect: {feature: "Clouds"}})`. Region crops do not change the coordinate origin. Read the same document used to render the preview. Keep its existing revision and layer information. Unsupported paths return an explicit unavailable status rather than an empty match. Do no extra spatial work on ordinary observations.

Use the fork's featuresAt, featuresTouching and featuresOverlapping queries. Touching uses the native adjacency rule including a one-pixel gap. Overlap requires shared mask pixels. Never estimate these relationships from bounding boxes. Return bounded lists with omitted counts and hide internal protection masks everywhere. Include the named mask's bounds, area and protection state. Its mean colour was measured when the mask was set and must be labelled accordingly.

### Follow-up work

Capture the native document revision before a move independently of the bridge's revision hash. After settling, changedRect gives a conservative search area. It can cover the entire document when history expires. Compare aligned pixels to distinguish a redraw from visible progress. Keep a baseline for the intended region before painting or report missing evidence. Never synthesize a before view from the after image.

Collect whole, context and detail views as separate labelled observations. Test them separately against whole-view review before enabling any combined review. Earlier new-ground tests showed that sending several unlabelled details together can reduce accuracy. Publish evidence to consumers without deciding artistic success.

Use native change notifications to invalidate cached observations and inform the existing element registry. Coalesce events and disconnect on close. Agent attribution during simultaneous artist edits is ambiguous, so re-observe before acting. Keep segmentation as preview until measured on thin, occluded and low-contrast edges. The fork's skyline accuracy test remains an expected failure.

## Risks and rollout

Native queries run on the document thread. Limit calls to a single requested point or named feature. Measure latency on large masks before release. A missing binding should leave the preview usable. Removing the optional query restores the previous path without migrating study data.

## Bounded comparisons

The painter can explicitly track one rectangle up to 1024 square per session.
The next comparison consumes that baseline. The host retains a native crop and
margin up to 2048 square in memory. The plugin reads the projection already
used for the observation. It checks live document identity, dimensions and
native revision around capture. The normal whole view accompanies aligned
context and actual-pixel detail pairs. Only the current comparison retains
those extra images in the painter history. The margin count excludes target
pixels. No claims are made about pixels outside the captured area or who
painted them. Redraw bounds can include the entire document after history
expires. This observation never initiates undo or changes review policy.

## On-demand cache invalidation and detached previews

The canvas Finder uses the full observation revision and document identity before
each cache lookup. This catches a changed pixel that disappears in the downsized
preview. The native changedRect log already coalesces redraws. No extra listener
is installed by this patch. Live registry notifications remain a separate task.

An explicit preview can use a native magnetic outline or a pair of foreground
and background hints for lazy brush segmentation. Both return detached masks
with a 1200 ms worker budget. Only the requested region is shown, at most 1024
square. A preview cannot install a selection. Adoption and default review
changes remain gated on live measurements.
