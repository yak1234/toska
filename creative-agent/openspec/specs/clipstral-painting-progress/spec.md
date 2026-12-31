# clipstral-painting-progress Specification

## Purpose
Help the painter inspect subject changes across moves while reserving artistic judgment for the reviewer and artist.

## Requirements

### Requirement: Local element progress
Toska SHALL compare fixed registered regions across an Agent move with local Clipstral and distinguish textual intention from source identity.

#### Scenario: Adding a second object
- **WHEN** a second registered object is added and the first object's pixels are unchanged
- **THEN** the new object's semantic delta is reported separately from preservation of the first

#### Scenario: No valid measurement
- **WHEN** setup is incomplete, inference fails or the canvas has changed identity
- **THEN** no substitute score is produced and the panel identifies the unavailable evidence

#### Scenario: Artistic discretion
- **WHEN** a kept move departs from its source
- **THEN** the next painter receives advisory evidence without automatic rejection, completion or undo
