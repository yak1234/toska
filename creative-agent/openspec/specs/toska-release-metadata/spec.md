# toska-release-metadata Specification

## Purpose
Keep the packaged version and its release notes aligned for update distribution.

## Requirements

### Requirement: Versioned release notes
A Toska update SHALL have a version newer than the previous release and matching artist-facing notes.

#### Scenario: Packaging an update
- **WHEN** a release version is selected
- **THEN** its matching Markdown notes are available to GitHub and the update feed

### Requirement: Local memory update notes
The release introducing local history and visual progress SHALL explain local migration and model setup.

#### Scenario: Updating an existing installation
- **WHEN** the artist reads the update notes
- **THEN** the notes identify backup requirements, consent, model size and possible provider costs
