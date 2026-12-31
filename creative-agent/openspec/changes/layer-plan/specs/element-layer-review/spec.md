## ADDED Requirements
### Requirement: Reversible review of owned layers
Toska SHALL distinguish the kept painted foundation from additions and allow reversible visibility review of independently owned local edits and later work without changing artist layers.

#### Scenario: Named edit
- **WHEN** an artist keeps an edit to a named element
- **THEN** the review lists that element and relates it to its recorded layers even after another move

#### Scenario: Compare foundation
- **WHEN** the artist hides the changes after the foundation and restores them
- **THEN** only eligible later layers that were showing are hidden and restored

#### Scenario: Unsafe ownership
- **WHEN** a requested comparison involves changed, missing or shared layers
- **THEN** Toska refuses it before changing any layer

#### Scenario: Flattened reference
- **WHEN** Finder observes a subject painted into a flat base
- **THEN** the observation alone grants no ownership of the base
