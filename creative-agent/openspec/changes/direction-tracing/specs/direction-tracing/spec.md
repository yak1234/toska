## ADDED Requirements

### Requirement: Direction tracing
The companion SHALL record the requested and effective fidelity and the review outcome in Langfuse without copying reference paths or study history.

#### Scenario: A move uses a per-target creative direction override
- **WHEN** a move uses a per-target creative direction override
- **THEN** its decision records the applied policy separately from the original direction
