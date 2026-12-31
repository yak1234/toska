# foundation-elements Specification

## Purpose
Identify and retain distinct subjects in a transferred painting so later edits can be located and reviewed independently.

## Requirements

### Requirement: Discover visible foundation elements
The Agent SHALL use the configured Finder to request distinct visible regions once after a completed whole-picture transfer when enabled. It SHALL store valid boxes in canvas pixels in the existing element registry without claiming layers or replacing local edit records.

#### Scenario: Repeated visible subjects
- **WHEN** Finder returns distinct left and right instances after the transfer
- **THEN** subsequent agent context and local edits can use their individual positions

#### Scenario: Unavailable or disabled discovery
- **WHEN** the setting is off, no model is available or the request fails
- **THEN** the painting remains reviewable and no speculative entries are added

#### Scenario: Undo
- **WHEN** the foundation move is undone
- **THEN** its discovered elements disappear and previous records return

#### Scenario: Partial transfer
- **WHEN** the transfer is incomplete or confined to a local area
- **THEN** no foundation discovery runs

#### Scenario: Structured output budget
- **WHEN** Toska requests a foundation inventory
- **THEN** it allows up to 32,768 output tokens subject to a lower model maximum and discards length-truncated replies

### Requirement: Register painted subjects automatically
The Agent SHALL persist named painted contributions, canvas bounds, available source IDs and attributable relative depth in the chat registry, without assigning ownership from visual overlap.

#### Scenario: Completed placement
- **WHEN** a local transfer completes on new layers with a matching approved placement
- **THEN** the registry records the source chain, layer IDs, painted region and planned depth with its origin

#### Scenario: Multiple native subjects
- **WHEN** one move creates separately named native subjects
- **THEN** each subject keeps its distinct layer IDs and bounds through Keep

#### Scenario: Missing evidence and Undo
- **WHEN** a move lacks reliable depth or is undone
- **THEN** missing depth stays unknown and Undo restores previous entries

#### Scenario: Native depth estimate
- **WHEN** the painter supplies a unique relative depth for a named native layer subject
- **THEN** the recorded depth is labeled as a painter estimate and cannot override transfer geometry
