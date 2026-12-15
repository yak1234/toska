## ADDED Requirements
### Requirement: Durable conversations
Toska SHALL persist new conversations using Pi Durable when enabled, including plans, edits, painting, composition, folders and workers, and preserve the runtime of existing conversations.

#### Scenario: Duplicate request
- **WHEN** a submission is repeated after a restart
- **THEN** Toska returns its existing state without starting duplicate work

#### Scenario: Legacy history
- **WHEN** the default runtime changes
- **THEN** older conversations remain readable through their original runtime

### Requirement: Explicit recovery
Toska SHALL keep interrupted work paused until the artist requests Resume and the saved target is verified.

#### Scenario: Interrupted write
- **WHEN** a paint operation or image generation loses its response
- **THEN** Toska reconciles the receipt and pauses if the outcome is uncertain

#### Scenario: Canvas changed
- **WHEN** Resume finds an externally edited painting
- **THEN** Toska requires review before painting

### Requirement: Stage assessment
Toska SHALL keep the approved objective separate from stage corrections and distinguish service failures from visual judgments.

#### Scenario: Local correction
- **WHEN** a material instruction mentions following the reference and lighting begins
- **THEN** lighting is evaluated against the approved objective and current stage without the material instruction

#### Scenario: Decision failure
- **WHEN** the provider returns an error or invalid response
- **THEN** the trace records a sanitized failure category and the assessment stays unknown
