## ADDED Requirements

### Requirement: Evaluate prompt-based discovery in isolation
The benchmark SHALL stage ten optional skills in an isolated companion copy, select at most three recommendations using the artist prompt alone and preserve the original installation.

#### Scenario: No relevant request
- **WHEN** an unrelated prompt matches no skill
- **THEN** no skill is recommended

#### Scenario: Intent matches a local repair
- **WHEN** the artist requests a local repair
- **THEN** skill discovery can recommend recovery and selection guidance without consulting evaluation labels

#### Scenario: Build identity differs
- **WHEN** the selected companion does not match the expected build
- **THEN** staging refuses to proceed

### Requirement: Generate a reproducible assignment matrix
The generator SHALL use five paintings for each of five styles and produce five assignments per painting.

#### Scenario: Complete manifest
- **WHEN** all twenty-five works are supplied in a stable order
- **THEN** the matrix contains 125 distinct assignments with one pilot painting per style
