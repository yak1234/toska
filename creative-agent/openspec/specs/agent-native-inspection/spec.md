# agent-native-inspection Specification

## Purpose
Give Agent native-resolution evidence for whole-picture review and completion while preserving local scope and creative choices.

## Requirements

### Requirement: Default whole-picture review in Agent

Agent SHALL offer native inspection for whole-picture painting by default and request it before global refinement or final completion. Inspection SHALL preserve intentional variation and disclose partial coverage.

#### Scenario: Finishing a painting
- **WHEN** an eligible move declares the request complete without current inspection and has turns available
- **THEN** Agent requests a review of the current painting once before accepting completion

#### Scenario: Targeted changes
- **WHEN** a move is restricted to a selection or guides
- **THEN** Agent does not start a whole-picture sweep

#### Scenario: Inspection alone
- **WHEN** the artist explicitly asks only to inspect the attached painting
- **THEN** Agent provides a read-only inspection without a painting move
