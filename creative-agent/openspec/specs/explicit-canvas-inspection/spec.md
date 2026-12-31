# explicit-canvas-inspection Specification

## Purpose
Let artists ask for a read-only review at canvas resolution and see how much of the painting the model assessed.

## Requirements

### Requirement: Default explicit inspection in Ask

With a fresh attached canvas and vision model, Ask SHALL offer native inspection for explicit whole-painting inspection requests without requiring a setting. It SHALL preserve local scope and respect negation.

#### Scenario: Ordinary inspection language
- **WHEN** the artist asks “Inspect the painting. Do not paint.”
- **THEN** Ask requests a read-only native sweep without requiring an additional instruction

#### Scenario: Unrelated or local request
- **WHEN** the artist asks about mood, requests only a selected area or declines inspection
- **THEN** the whole-document inspection tool stays inactive

### Requirement: Inspections report actual coverage

The inspector SHALL partition the entire document into bounded native views and credit only acknowledged views. It SHALL disclose partial coverage and reject evidence from a changed document.

#### Scenario: Large document
- **WHEN** a review completes over several batches
- **THEN** the assessed native cores cover every row and column and the inspection leaves the painting and undo history unchanged

#### Scenario: Stale or interrupted batch
- **WHEN** the document changes or a review cannot finish
- **THEN** Ask reports the gap without claiming a complete assessment
