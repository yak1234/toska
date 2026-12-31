## ADDED Requirements
### Requirement: Depth-aware composition previews
Toska SHALL allow separately named subject appearances to share one source, order them by relative depth, and preserve valid support points and scale through preview selection.

#### Scenario: Multiple appearances
- **WHEN** one subject occupies two planes in an approved preview
- **THEN** both named placements survive and the nearer appearance renders over the farther one

#### Scenario: Perspective
- **WHEN** a support point and valid horizon calibration are provided for an upright subject
- **THEN** its projected height scales with distance from the horizon and its base aligns with the support

#### Scenario: Missing or invalid geometry
- **WHEN** no valid depth layout can be obtained
- **THEN** Toska retains ordinary placement or a safe local preview without silently dropping required sources

#### Scenario: Existing foundation
- **WHEN** the artist follows an adapted foundation with a brief and a short continuation
- **THEN** the preview retains the earlier directions and uses the established foundation without inserting the original as another subject

#### Scenario: Requested overlap of two appearances
- **WHEN** a planner supplies a valid overlap fraction for two appearances of the same source
- **THEN** the preview applies the requested horizontal box overlap at the projected scale and carries the adjusted positions into approval

#### Scenario: Structured output budget
- **WHEN** Toska requests a composition plan
- **THEN** it allows up to 32,768 output tokens subject to a lower model maximum and discards length-truncated replies

#### Scenario: Shared floor bounds
- **WHEN** overlapping copies have direct heights and the planner identifies a common floor under both feet
- **THEN** adjust their vertical placement together to fit both feet inside that floor where possible without changing their relative scale

### Requirement: Optional local depth check
Toska SHALL require opt-in for downloading and using a pinned local depth model to refine floor support in composition previews.

#### Scenario: Shared support
- **WHEN** one or more upright appearances on an identified common floor would float above the measured floor boundary
- **THEN** the renderer may translate the subjects together onto the floor and carry the new positions through approval

#### Scenario: No reliable estimate
- **WHEN** local depth is disabled, unavailable or ambiguous
- **THEN** the existing planner positions remain usable without a depth adjustment

#### Scenario: Cancellation
- **WHEN** the artist cancels during depth estimation
- **THEN** stop the worker and do not post a preview
