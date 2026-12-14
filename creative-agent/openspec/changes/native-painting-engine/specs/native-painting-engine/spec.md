## ADDED Requirements
### Requirement: Approved stages
Toska SHALL present a reference plan before painting, then run ground, edges, material, lighting and final review in sequence on Start painting.

#### Scenario: Pause
- **WHEN** a stage needs artist input or Guide cannot verify visible progress
- **THEN** the next stage waits and the stage remains reviewable

### Requirement: Native painting and perception
Toska SHALL offer adaptive material brushwork, bounded relighting, whole-canvas inspection and aligned detail inspection when supported.

#### Scenario: Detail recovery
- **WHEN** the reference reveals missing focal detail
- **THEN** the painter can target that region while preserving protected areas

### Requirement: Alternatives
Toska SHALL offer two previews for a composition or major lighting choice and respect Auto-approve and the chat image allowance.

#### Scenario: Insufficient allowance
- **WHEN** native composition falls short and the image allowance is exhausted
- **THEN** the host retains native choices and does not issue an image edit

### Requirement: Persistent stage history
Toska SHALL retain stage previews and editable layers without requiring a full document copy at every step.

#### Scenario: Reopen
- **WHEN** the artist reopens a saved study
- **THEN** its visual timeline is available with the saved painting

### Requirement: Folder outputs
Toska SHALL distinguish a shared composition from separate selected paintings.

#### Scenario: Resume a selection
- **WHEN** a separate painting is incomplete
- **THEN** completed outputs are preserved and the original unfinished conversation is identified
