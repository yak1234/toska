## ADDED Requirements
### Requirement: Measured brush geometry
Toska SHALL use measured preset footprints for adaptive material marks where available and cap them by available space.

#### Scenario: A narrow detail
- **WHEN** a bristle tip cannot resolve in the local feature width
- **THEN** the planner reports the constraint and limits automatic size

### Requirement: Directional paint
Toska SHALL preserve the chosen stroke layout on replay and expose native pen variation to material recipes.

#### Scenario: Material handling
- **WHEN** a material is painted with wet pickup
- **THEN** the underlying canvas supplies the sampled paint and an explicit palette remains binding

#### Scenario: Study ground
- **WHEN** an automatic study paints a complete reference ground
- **THEN** native marks vary with local form inside the existing budget

### Requirement: Independent inspection
Toska SHALL preserve the full-stage baseline across material inspections and keep brushwork scores out of approval.

#### Scenario: Subtle mark
- **WHEN** the sampled tile shows little change
- **THEN** the painter can inspect the local evidence and no numeric threshold alone commands a retry
