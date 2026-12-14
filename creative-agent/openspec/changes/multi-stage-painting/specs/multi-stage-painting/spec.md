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

### Requirement: Stage guidance and procedural painting
Toska SHALL supply the matching guide for the current study step and prefer bounded procedural strokes for broad material work while preserving the artist's controls.

#### Scenario: Existing reference instructions
- **WHEN** the underpainting already includes the reference transfer guide
- **THEN** Toska supplies that guide once in the current prompt

#### Scenario: Material treatment
- **WHEN** an approved study reaches material brushwork
- **THEN** the painter receives the material guide and a preference for native stroke recipes
- **AND** generated strokes are permitted while any typed strokes in the same batch retain their normal limits

#### Scenario: Pointillism across a large surface
- **WHEN** an artist requests broad pointillist work without restricting the method
- **THEN** the painter receives a shared initial dot budget across colors based on area and brush size
- **AND** guidance calls for inspecting the first pass before increasing density and respecting the artist’s requested density

### Requirement: Skill execution evidence
Toska SHALL distinguish recommendations, host injection, successful skill reads, matching paint operations and visual verification in saved Agent moves and in Langfuse when tracing is enabled.

#### Scenario: Recommendation without execution
- **WHEN** a skill is recommended or injected without a matching successful painting tool
- **THEN** the skill is absent from applied and visually verified results

#### Scenario: Verification requires a specific effect
- **WHEN** one supported skill has a matching operation and the visual review confirms both the requested change and the technique
- **THEN** the move may report that skill as visually verified if there is no undo or unresolved warning
- **AND** attribution remains unverified when multiple matching skills make the result ambiguous

### Requirement: Evaluate visibility independently of fidelity
Toska SHALL ask the configured visual decision model whether an eligible painting move made a sufficiently visible change using the before and after canvas and the artist's intent.

#### Scenario: A faint result in Guide mode
- **WHEN** the result is confidently insufficient for the requested strength
- **THEN** automatic approval waits for review and the paint stays available to keep or undo

#### Scenario: Observation or model unavailable
- **WHEN** the image or decision is unavailable or inconclusive
- **THEN** the system does not grant visual verification or automatically reject the move

#### Scenario: Evaluation mode
- **WHEN** the decision model is in evaluation mode
- **THEN** the result is recorded without changing approval behavior

### Requirement: Inspect the existing paint before refinement
After the ground, Toska SHALL compare the full-size painting to the placed reference for an eligible unmasked five-stage move. It SHALL provide up to three candidate regions to the painter and record the inspection in move evidence.

#### Scenario: Different stages inspect different properties
- **WHEN** an underpainted study enters a refinement step
- **THEN** edges and final review identify missing contrast, brushwork identifies extra texture, and lighting identifies signed brightness differences
- **AND** the inspection does not paint, recommend protected regions or grant completion credit

#### Scenario: The comparison is unavailable
- **WHEN** the plugin lacks directional measurements
- **THEN** the painter receives a visual inspection fallback and targeted edge recovery cannot silently paint the whole canvas

### Requirement: Recover selected edges without smoothing
Toska SHALL provide one bounded stroke-only recovery round via refine_to_goal with focus lost_edges.

#### Scenario: The reference contains a sharper boundary
- **WHEN** the painter chooses lost-edge recovery on an underpainted study
- **THEN** at most three eligible regions receive native form-following strokes without a smoothing layer or automatic accents
- **AND** the active mask, protected areas, Stop and Undo remain effective
- **AND** the tool reports missing contrast before and after where available without advancing the normal refinement ladder

#### Scenario: A region has no lost contrast
- **WHEN** only excess texture or color differences remain
- **THEN** targeted recovery leaves the region alone and grants no applied-skill credit for an empty pass
