# scene-graph Specification

## Purpose
Let Agent trace subject relationships and the evidence behind them within the current painting.

## Requirements

### Requirement: Read current painting relationships
Toska SHALL accept structured relationship evidence for known subjects, preserve confidence and origin, and expose bounded read-only neighborhood queries.

#### Scenario: Agent asks what depends on a figure
- **WHEN** a figure has a shadow, source image and layer
- **THEN** the tool can return those links with evidence and distinguish incoming and outgoing edges

#### Scenario: Invalid evidence
- **WHEN** a model invents a layer link or supplies ambiguous endpoints
- **THEN** the host ignores that claim without discarding the painting

#### Scenario: Undo and resume
- **WHEN** a move is undone or the chat is restored
- **THEN** only links supported by the active registry and current move history are returned

### Requirement: Compile structured graph data safely
Toska SHALL bind structured data to fixed SurrealQL queries for committed scenes and limit local traversal to the current visible registry.

#### Scenario: Unsaved or filtered view
- **WHEN** the agent looks up a scene different from the committed revision
- **THEN** the result uses the current local snapshot and does not expose stale relationships
