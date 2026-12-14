## ADDED Requirements

### Requirement: Connected model catalog
The companion SHALL refresh connected model lists on startup, hourly while idle and on request. Preserve saved models if the endpoint fails.

#### Scenario: A connected provider fails to return a valid catalogue
- **WHEN** a connected provider fails to return a valid catalogue
- **THEN** the previous usable catalogue remains available
