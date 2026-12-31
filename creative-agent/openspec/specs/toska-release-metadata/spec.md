# toska-release-metadata Specification

## Purpose
Keep the packaged version and its release notes aligned for update distribution.

## Requirements

### Requirement: Versioned release notes
A Toska update SHALL have a version newer than the previous release and matching artist-facing notes.

#### Scenario: Packaging an update
- **WHEN** a release version is selected
- **THEN** its matching Markdown notes are available to GitHub and the update feed
