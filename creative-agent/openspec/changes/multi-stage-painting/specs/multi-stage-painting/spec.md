## ADDED Requirements

### Requirement: Routing by requested work
Toska SHALL distinguish canvas coverage from an instruction to perform multiple steps and SHALL respect explicit direct painting requests without discarding existing protections.

#### Scenario: One move over the painting
- **WHEN** an artist requests edge refinement across the whole painting in one move without a plan
- **THEN** Toska routes directly to painting even if the decision model predicts several steps
- **AND** a clearly global instruction alone does not trigger a part selection question

#### Scenario: Local protection
- **WHEN** the artist requests a change within a selected area
- **THEN** Toska preserves the selection and its existing boundary checks

### Requirement: Five-stage study
Toska SHALL provide an opt-in five-stage plan in Agent mode for a single goal image and wait for approval before painting.

#### Scenario: Prepare a study
- **WHEN** the artist asks to paint the reference in five stages on an unrestricted canvas
- **THEN** the plan presents underpainting, shapes and edges, material brushwork, lighting and atmosphere, and final review in that order
- **AND** no painting starts until the artist approves

#### Scenario: Revise a draft
- **WHEN** the artist asks for warmer lighting before starting
- **THEN** the objective incorporates the edit, the step identities stay stable and the plan still requires approval

#### Scenario: Develop the existing painting
- **WHEN** the artist keeps a study step
- **THEN** Toska advances to the next open step on the same painting or completes the plan if no steps remain
- **AND** later stages retain the original request and cannot start or continue a reference transfer

#### Scenario: Retry or skip
- **WHEN** the artist retries or skips a step
- **THEN** the existing step controls target its stable identity and preserve the other accepted steps

### Requirement: Review intentional departures
Toska SHALL measure reference divergence while allowing requested expressive marks and checking for independent damage.

#### Scenario: Intentional brushwork
- **WHEN** an artist requests expressive brushwork and a stage changes the surface appearance
- **THEN** increased reference distance alone does not undo the change
- **AND** review still checks for lost identity, artifacts and covered protected features

#### Scenario: Return to fidelity
- **WHEN** an artist asks to match the reference again
- **THEN** the previous expressive instruction does not exempt the restored aspects from fidelity review
