## ADDED Requirements

### Requirement: Defer repeat packages without weakening release validation
The workflow SHALL run companion checks on each push to main and pull request. Only positively classified companion, plugin or documentation changes may defer native packaging. A full manual dispatch SHALL retain the native build, tests and model smoke checks.

#### Scenario: Small change
- **WHEN** every path in a push qualifies for lightweight validation
- **THEN** the agent suites run and the native package is deferred until a full dispatch

#### Scenario: Native or uncertain change
- **WHEN** a push includes C++, packaging, model dependencies or an unknown path or the base cannot be read
- **THEN** the workflow requests full validation

#### Scenario: Scheduled batch
- **WHEN** the current main revision has a passing fast push and its native job was skipped
- **THEN** a daily check requests full CI for main without publishing stable

### Requirement: Protect promotion identity
The Dev updater SHALL require a successful native package job in the trusted run before download. Publishing a separate integration branch SHALL leave the stable source ref unchanged.

#### Scenario: No new package
- **WHEN** the trusted run explicitly skipped the native job
- **THEN** the updater defers and leaves the installed Dev build untouched

#### Scenario: Draft publication
- **WHEN** a non-main publication succeeds
- **THEN** only its branch ref advances and the stable QA checkout is not synchronized

### Requirement: Keep every required native test in the Dev build
The macOS Dev build SHALL compile the application, dependencies and every native program in agent/ci-tests.txt. It MAY omit other registered tests from the default build. The ordinary full build SHALL remain available.

#### Scenario: Missing test target
- **WHEN** the test list is empty or a listed target is not registered
- **THEN** Dev CI configuration fails

#### Scenario: Packaging fails after compilation
- **WHEN** a trusted main build completes compilation and then fails validation or packaging
- **THEN** its compiler cache may be saved, the job stays failed and no Dev package is uploaded

### Requirement: Bound the work on routine pushes
Toska SHALL run both the plugin and companion suites on Linux in parallel for positively identified lightweight changes. Both suites SHALL be required. Full builds SHALL continue to require Mac checks.

#### Scenario: No Mac runner available
- **WHEN** a push edits only companion prompts or source covered by the fast path
- **THEN** the checks can complete without asking for a Mac and no package is eligible for promotion

### Requirement: Cache completed compilation separately
Dev CI SHALL save compiler results before running the native test manifest and verify revision identity before packaging.

#### Scenario: Native test groups
- **WHEN** the Dev CI test groups execute with separate temporary home directories
- **THEN** each listed program is assigned once and either group's failure or missing output blocks packaging
