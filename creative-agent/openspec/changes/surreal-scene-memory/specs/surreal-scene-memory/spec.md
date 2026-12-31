## ADDED Requirements
### Requirement: Persistent painting intelligence
Toska SHALL save and restore named elements and relationships in an embedded SurrealDB store isolated by chat, with the existing bounded scene lookup.

#### Scenario: New scene and Undo
- **WHEN** a chat saves or undoes a painting move
- **THEN** only the committed scene is read on resume and unrelated chats remain unchanged

#### Scenario: Migration and export
- **WHEN** an old registry is saved or a chat is exported and imported
- **THEN** the elements, identities and evidence round-trip without needing the original database

#### Scenario: Interrupted save
- **WHEN** scene persistence fails
- **THEN** the previous chat checkpoint remains available

### Requirement: Local memory operations
Toska SHALL store, index, rank and retrieve memories on device without remote memory services, remote embeddings, telemetry uploads or automatic model downloads.

#### Scenario: Offline or missing model
- **WHEN** networking is disabled and no local embedding weights are available
- **THEN** text, spatial and graph recall remain available without a network attempt

#### Scenario: Configured painting provider
- **WHEN** a remote painting model is configured
- **THEN** only selected prompt evidence may enter the existing model request and memory indexes, retrieval traces and unrelated records stay local

### Requirement: Automatic spatial and semantic recall
Toska SHALL select relevant evidence before planning and painting within explicit record and token budgets, independently of recent list position. It SHALL preserve explicit scene lookup and locked instructions.

#### Scenario: Earlier doorway
- **WHEN** a request describes a doorway outside the latest 32 elements and its associated figure was placed more than four moves ago
- **THEN** the agent receives relevant source, layer, geometry, known depth and neighboring subject evidence without first calling query_scene

#### Scenario: Ambiguous or changed scene
- **WHEN** two openings match or an unsaved edit changes a placement
- **THEN** recall reflects the visible edit, identifies uncertainty and avoids asserting an unsupported identity or occlusion

### Requirement: Episodic evidence
Toska SHALL distinguish current facts from superseded, rejected and undone observations, retaining bounded history with provenance across restarts.

#### Scenario: Rejected generated detail
- **WHEN** an artist rejects an AI-generated defect and undoes its placement
- **THEN** the correction remains available as past evidence and the defect is excluded from current facts and artistic goals

#### Scenario: Failed publication
- **WHEN** a staged move fails to commit or is retried
- **THEN** recall exposes no unpublished events and no duplicate outcomes

### Requirement: Artist-controlled procedural memory
Toska SHALL keep techniques and preferences scoped to the source chat unless the artist explicitly approves wider reuse. The artist SHALL be able to inspect, correct and forget saved guidance.

#### Scenario: Creative direction
- **WHEN** the artist wants equally rich but distinct doorways
- **THEN** recall preserves that aim without requiring identical designs or treating generated reference errors as constraints

#### Scenario: Reuse and override
- **WHEN** an approved preference is relevant to another project
- **THEN** only approved guidance crosses the boundary, current instructions take precedence and revocation prevents later recall

### Requirement: Memory lifecycle
Toska SHALL bound historical storage, remove dependent indexes on deletion and preserve authorized chat evidence in portable archives.

#### Scenario: Portable and legacy chats
- **WHEN** a chat is imported on another device or a legacy chat has no memory history
- **THEN** indexes rebuild locally from available evidence without inventing past events or importing unrelated artist preferences

#### Scenario: Forgotten source
- **WHEN** the artist deletes a chat
- **THEN** its scene evidence, historical records and derived search entries are no longer retrievable

### Requirement: Agent workflow integration
The planning and painting agent SHALL receive fresh evidence through the request hook. It SHALL be able to search by description or canvas region and inspect an exact match with query_scene. Search SHALL be read-only.

#### Scenario: A skill needs a related subject
- **WHEN** a placement or repair skill needs context beyond automatic recall
- **THEN** it can search the current scene for candidates, inspect their links and verify placement against current pixels without changing the painting or declaring a move complete

### Requirement: Private local conversation migration
Each profile SHALL migrate only its existing conversations and session entries to SurrealDB and SHALL fail closed on missing or corrupt payloads. Builds SHALL exclude user databases.

#### Scenario: Upgrade
- **WHEN** a compatible installation opens older records
- **THEN** all indexed chat bodies and ordered transcripts are verified before switching the index, and search, image references, resume and export still work

#### Scenario: New installation
- **WHEN** a profile has no prior chats
- **THEN** it starts empty without downloading any conversations

### Requirement: Relocatable Mac engine
The packaged native engine SHALL use a bundle-relative install name before signing.

#### Scenario: Upstream build path
- **WHEN** the npm module identifies itself with an absolute build path
- **THEN** the staged copy has a relative identifier and the signed bytes match the release manifest

### Requirement: SurrealDB-only live profile
Toska SHALL use embedded SurrealDB for live catalogs, images, turn checkpoints and painting journals. SQLite access SHALL be limited to legacy reads.

#### Scenario: New installation
- **WHEN** an artist creates, searches, paints, resumes and exports a chat
- **THEN** no Toska SQLite database is created and duplicate painting operations stay suppressed

#### Scenario: Upgrade an existing profile
- **WHEN** a local legacy profile is opened
- **THEN** Toska verifies the imported data before switching, preserves original records and refuses incomplete state
