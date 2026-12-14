## ADDED Requirements

### Requirement: Inspect registered features without changing the painting
Toska SHALL support optional inspection during a bound canvas observation without changing selection, protection, layer contents or undo history. It SHALL use document pixels and return only registered, non-system features.

#### Scenario: A point inside several masks
- **WHEN** the painter inspects a document point while observing a cropped region
- **THEN** the result names the masks covering that document point and reports how many visible matches were omitted

#### Scenario: No registered object
- **WHEN** the point has no registered feature
- **THEN** the result contains an empty list without asserting that the picture is empty

#### Scenario: The document lacks a binding
- **WHEN** the requested query is unavailable
- **THEN** the preview remains available and the inspection explicitly reports unavailability

#### Scenario: Ordinary observation
- **WHEN** the agent omits inspection
- **THEN** no additional spatial queries run and the response shape stays unchanged

### Requirement: Distinguish adjacency from overlap
Toska SHALL report a named mask's bounds, area, protection, stored mean colour when valid, and bounded separate lists for touching and overlapping masks using the document's native queries.

#### Scenario: Registered neighbours
- **WHEN** a named mask touches one neighbour and overlaps another
- **THEN** each neighbour appears in its corresponding list and the stored colour is identified as a historical measurement

#### Scenario: Hidden or absent name
- **WHEN** a name belongs to an internal mask or does not exist
- **THEN** both return the same missing result

#### Scenario: Malformed query
- **WHEN** the query has multiple targets, invalid coordinates or unknown options
- **THEN** the plugin rejects it before spatial inspection

### Requirement: Report evidence of change
Toska SHALL associate change evidence with one document and revision interval and distinguish visible change from an invalidated rectangle.

#### Scenario: Ineffective repair
- **WHEN** a requested repair has no measurable visible effect
- **THEN** include the target region and report the absence of measured change independently of damage findings

#### Scenario: Stale baseline
- **WHEN** the document changes or the before view is unavailable
- **THEN** report unavailable comparison evidence and never compare unrelated documents

### Requirement: Count visible differences in bounded projection crops
The document SHALL count different premultiplied RGBA8 pixels in aligned images of at most 4,194,304 pixels without writing to the canvas.

#### Scenario: Transparent colour changes
- **WHEN** hidden RGB values change beneath zero alpha
- **THEN** the count excludes those pixels

#### Scenario: Invalid input
- **WHEN** a crop is empty, oversized or a different size from its counterpart
- **THEN** the result is unavailable rather than a zero change count

### Requirement: Invalidate cached spatial results
The Finder SHALL include the live document identity, full observation revision and canvas dimensions in its canvas cache key.

#### Scenario: A small edit is invisible in the preview
- **WHEN** the full observation revision changes while the resized image remains identical
- **THEN** the old canvas mask is not reused

### Requirement: Preview detached masks
Toska SHALL provide a read-only native mask preview using a short outline or foreground and background seeds inside a requested rectangle. It SHALL discard stale or unavailable results.

#### Scenario: Candidate boundaries
- **WHEN** a native candidate is available at the observed revision
- **THEN** the painter receives a labelled grayscale preview without changing the document selection or history

#### Scenario: The artist paints during a preview
- **WHEN** the revision changes during the native computation
- **THEN** the candidate is discarded
