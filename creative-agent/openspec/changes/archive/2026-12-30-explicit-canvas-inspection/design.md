## Context

A document may exceed the vision model's input size. The plugin's read-only peek operation uses its own default long side. Use the smaller of that limit and the painter's configured view size.

## Decisions

Keep inspection inside the existing Ask conversation. Resolve scope before offering the tool. Split the document into disjoint cores with overlap for context. Return up to four images per call, starting with a guide-free overview. Label the document rectangle and image dimensions. Credit only a batch the model acknowledges with an assessment. Preserve the document ID and revision across calls and discard evidence on mismatch. Stop on missing or reduced detail, cancellation or a turn limit.

## Risks

More views consume context. A completed sweep means the painter assessed the supplied views. It cannot guarantee that the painter noticed every flaw. Leave ordinary questions and editing workflows alone.
