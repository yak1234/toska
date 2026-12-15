# Multi-stage painting in Toska

## Why
An artist can ask for a single edge pass across the whole painting and get a full plan. A reference study can also finish after the first layer of uniform dabs. Artists need to control the amount of work independently of the area it covers, and to request expressive changes while keeping important features intact.

## What Changes
- Distinguish one direct move from a sequence, including when Luna is unsure.
- Offer an explicit five-stage study for one goal image through the existing Agent plan controls.
- Respect intentional departures during review while retaining evidence of drift, protected areas and artist constraints.

## Impact
The companion owns routing, plan state and review. Existing native painting operations and the panel remain the execution surface. Existing plans and the default single-move workflow remain available.

## Native detail recovery

The first 20 saved benchmark composition outputs each stopped after one reference transfer. Add full-resolution measurements to guide the subsequent stages and a bounded edge pass that leaves soft areas alone. This change spans the Toska plugin and companion. The agent chooses where a departure is intentional.
