## Purpose

Defines a prototype-led desktop workflow for selecting a DSH version, changing only Launcher-owned advanced options, managing core and extension sources, supervising standard DSH Web processes, and opening the running Web surface without hidden state changes.

## ADDED Requirements

### Requirement: First-run uses defaults without a directory wizard

The launcher SHALL open its normal workspace and clone surface on first run. It SHALL create private defaults for Launcher-owned storage and explain that DSH owns the native profile, plugins, and Agent presets. Settings storage SHALL expose an explicit later change action rather than appearing in first-run setup.

#### Scenario: User starts the Launcher

- **WHEN** no Launcher state exists
- **THEN** the launcher creates validated defaults and enables workspace creation
- **AND** it states that `DSH_HOME` and `~/.dsh` are DSH-owned and are not moved or reset

#### Scenario: User selects an unsafe root

- **WHEN** a root conflicts with another root or the resolved native Harness home
- **THEN** the launcher identifies the rejected role and reason
- **AND** it leaves the previous registrations unchanged

### Requirement: Workspace onboarding supports explicit clone and revision choices

The launcher SHALL let the user select a managed workspace, Git remote, branch/tag/commit, Git executable, Node.js executable, and pnpm executable explicitly. It SHALL show progress, cancellation, observed remote/ref identity, exact resolved SHA, and blocking failures. It SHALL not silently choose a remote, ref, executable, or unmanaged checkout.

#### Scenario: User clones a selected remote

- **WHEN** all required selections validate and the user confirms clone
- **THEN** the launcher displays managed clone and exact-worktree progress
- **AND** it reports the resulting SHA and retained worktree identity

#### Scenario: Required onboarding choice is missing

- **WHEN** a remote, ref, working directory, tool, or root registration is unresolved
- **THEN** the launcher keeps the action blocked and identifies the missing choice
- **AND** it performs no partial clone or inferred selection

### Requirement: Sidebar follows the Launcher information hierarchy

The launcher SHALL use a narrow persistent sidebar with three presentation states: expanded cards, a collapsed icon rail, and hidden. It SHALL present the six primary entries in this exact order: Launch, Controller, Version management, Token usage, Settings, and Run. Controller SHALL follow Launch directly because launch output is its immediate next context. Run SHALL use a browser-window icon. The active entry SHALL have a visible selected state; collapsing the sidebar SHALL preserve the reachable name of every entry for assistive input. The sidebar SHALL NOT carry a floating control rail: the sidebar presentation control and the console tail control both belong to the status bar, so no Launcher chrome floats above the active route or the Run guest.

#### Scenario: User changes the active page

- **WHEN** the user selects a sidebar entry
- **THEN** the matching page becomes active without moving or reconfiguring any DSH-owned path

#### Scenario: Sidebar states leave the route plane unobstructed

- **WHEN** the sidebar is expanded, collapsed, or hidden
- **THEN** no floating Launcher control overlays the route content, and the Run guest's bottom-left footer receives pointer input in every sidebar state
- **AND** the hidden sidebar reserves no grid column and no overlay region for a control rail

### Requirement: Status bar owns the sidebar and console tail controls

The status bar SHALL be the single home for the two shell chrome controls. It SHALL place the sidebar presentation control and the console tail control as a leading control group before the read-only protocol, scope, and network text, keeping the read-only facts to the trailing side. The sidebar presentation control SHALL use a menu icon and the console tail control SHALL use a command-line icon so their purpose is recognizable without relying on labels alone. Both controls SHALL fit the status bar's own height without increasing it, expose an accessible name that states their next action, and remain keyboard reachable in every sidebar state. The sidebar control SHALL cycle expanded to collapsed to hidden and then back to expanded. The console tail control SHALL advertise unseen output with a small red dot and an accessible label, and reflect the tail's open state. While an operation is busy, the status bar SHALL keep both controls usable beside the busy strip rather than replacing them with it.

#### Scenario: User cycles sidebar presentation from the status bar

- **WHEN** the user activates the status bar's sidebar control while the sidebar is expanded
- **THEN** the sidebar reduces to its compact navigation rail and the control's accessible name states the next action
- **WHEN** the user activates it again
- **THEN** the sidebar hides while the control stays in the status bar at an unchanged position
- **WHEN** the user activates it while hidden
- **THEN** the expanded card sidebar returns

#### Scenario: Console tail opens from the status bar

- **WHEN** the user activates the status bar's console control
- **THEN** the shell-level console tail opens, and the control reports its expanded state
- **AND** unseen output marks the control with a badge instead of opening the tail by itself

#### Scenario: Busy operation keeps the controls reachable

- **WHEN** an operation reports progress and the status bar shows its busy strip
- **THEN** both controls remain visible and operable in the same leading group
- **AND** the busy strip stays a separate console entry point without moving or hiding either control

### Requirement: Token usage supports range-scoped daily model analysis

The Token usage page SHALL provide Overview and Statistics tabs. Statistics SHALL list the exact DSH-recorded token totals grouped by local calendar day and recorded model, with visible start and end date controls plus recent-range presets. It SHALL provide switchable column charts for daily total usage and daily per-model comparison using the same selected range; the exact totals table remains available as the readable comparison view. The range filter SHALL operate on Launcher-cached aggregates without rereading unchanged DSH session logs. A Refresh control SHALL have the same icon-and-label affordance as the version-management refresh controls and show an honest pending state while the authoritative log read is in progress. The Launcher SHALL use an event's recorded timestamp and active model header for daily attribution; usage records without a timestamp SHALL remain in session totals but SHALL NOT be assigned to an invented day.

#### Scenario: User narrows token statistics to a time range

- **WHEN** the user sets a start date, end date, or a recent-range preset
- **THEN** the daily model table immediately shows only records within that inclusive range
- **AND** the underlying DSH session logs are not reread solely because the range changed
- **AND** the sidebar makes the selected entry distinguishable

### Requirement: Launch page foregrounds only launch-critical state

The Launch page SHALL show the Launcher splash region, the selected launch revision, its exact DSH commit, current process state, and a direct start or stop action. It SHALL not make directory registration, plugin sources, or toolchain configuration compete with the launch action.

When a launchable revision is selected, the launch action SHALL be the page's only primary button and occupy the bottom-right of a persistent Launch action bar outside the scrollable page content. The selected-core card SHALL identify the current branch and exact DSH commit, and offer a secondary route to Version management. A core-update notice SHALL appear only when the Launcher has an authoritative update observation; it SHALL not reserve a card or claim that an update exists when no such observation is available. The action bar SHALL remain visible while the Launch content scrolls, without overlaying the content or adding spacer content to the scroll plane.

#### Scenario: No version is installed

- **WHEN** no managed DSH worktree exists
- **THEN** the Launch page states that no version can be started
- **AND** it directs the user to Version management without presenting a synthetic launch target

#### Scenario: User views a launchable revision

- **WHEN** the Launcher has a ready selected revision
- **THEN** the selected revision begins at the top-left and its start action sits in the bottom-right of the persistent Launch action bar
- **AND** the content can scroll independently without moving, overlapping, or creating a spacer region for that action
- **AND** the selected-core card shows current branch and exact commit with a route to explicit version management, without asserting an unobserved update

### Requirement: Launch page explains the selected product version and trusted source links

The Launch page SHALL identify the compiled Launcher version, explain that the selected DSH commit below is the launchable core identity, and state that native `~/.dsh` remains DSH-owned. It SHALL provide named actions for only the fixed DSHKer Launcher and DeepSeek Harness GitHub repositories. The Renderer SHALL NOT submit an arbitrary URL to Electron or open an unapproved destination.

#### Scenario: User opens a source repository

- **WHEN** the user chooses either source action on Launch
- **THEN** Electron main opens the matching fixed HTTPS GitHub URL in the operating-system browser
- **AND** the Renderer receives no general external-navigation capability

#### Scenario: Source action cannot open

- **WHEN** the operating system refuses the selected fixed source URL
- **THEN** the Launch page reports the failed action
- **AND** it does not substitute another URL or browser surface

### Requirement: Launcher settings provide stable release discovery

The Launcher SHALL expose update discovery in Launcher Settings as exactly idle, checking, up to date, update available, or failed. The current application version SHALL match the version used by the application metadata, installer, release manifest, and Git tag. A release SHALL be an available update only when its version is a higher stable semantic version than the current application; equal, older, prerelease, draft, malformed, or missing release data SHALL NOT be presented as a new version.

The Launcher SHALL start one update check in the background after its main window is usable. That check SHALL NOT delay first paint, route navigation, Harness preparation, or launch actions. Only an available higher stable version SHALL create a passive startup notice. A startup check failure SHALL NOT open a dialog or replace the current page; Launcher Settings SHALL retain the failed state and provide an explicit retry.

For a supported macOS arm64 or Windows x64 build, an available update SHALL identify exactly one matching installer asset. Download SHALL stream that exact asset to the system Downloads directory, expose determinate or indeterminate byte progress, and leave installation manual. A file that already exists at the exact destination SHALL fail without overwriting it. A missing asset, multiple matching assets, unsupported platform or architecture, unavailable public Release, invalid asset URL, or download failure SHALL produce a typed failed download state and SHALL NOT select another platform, architecture, release page, Actions artifact, or cached installer as a substitute. A release body MAY contain `### ... (zh-CN)` and `### ... (en-US)` sections; Settings SHALL show only the section matching the active Launcher language and SHALL show no release-notes section when that section is absent.

#### Scenario: Startup finds a higher stable version

- **WHEN** the usable main window starts a background check and the fixed release source returns one higher stable version with one exact platform installer
- **THEN** startup remains interactive and the Launcher exposes a passive update notice
- **AND** Settings shows the current version, newer version, and exact installer name

#### Scenario: Startup update discovery fails

- **WHEN** the background request fails, no public latest Release exists, or the release response is invalid
- **THEN** the current page and Launcher functions remain available without a failure dialog
- **AND** Launcher Settings shows the typed failed state and an explicit retry action
- **AND** no alternate update source or package is selected

#### Scenario: Current version is not older

- **WHEN** the latest accepted stable release is equal to or older than the current application version
- **THEN** Launcher Settings reports that the application is up to date
- **AND** no startup notice or download action is shown

#### Scenario: User downloads an available update

- **WHEN** the user chooses Download for a validated available update
- **THEN** Electron main downloads the one exact installer asset retained by the successful check to the system Downloads directory
- **AND** the Launcher shows download progress while bytes are received and a completed state after the file is saved
- **AND** the Launcher describes the unsigned package as a manual installation
- **AND** it does not overwrite an existing destination, install, replace, or restart the application silently

#### Scenario: User views localized release notes

- **WHEN** a release body contains both `zh-CN` and `en-US` sections
- **THEN** Settings shows only the section matching the selected Launcher language
- **AND** it renders the selected release notes as plain text

#### Scenario: Localized release notes are unavailable

- **WHEN** a release body does not contain a section for the selected Launcher language
- **THEN** Settings omits the release-notes section
- **AND** it does not display the other language as a substitute

#### Scenario: Release asset selection is ambiguous

- **WHEN** the release has no matching installer or more than one matching installer for the current platform and architecture
- **THEN** Launcher Settings reports a failed update check
- **AND** Download is unavailable
- **AND** the Launcher does not choose one of the candidates

### Requirement: Product display name preserves persistent Launcher identities

The desktop window, packaged application, release artifact names, product documentation, and fixed source action SHALL identify the product as DSHKer Launcher and use the `ankye/dshker` repository. The existing `dsh-launcher` application id, bundle id, IPC namespace, preference keys, resource names, and `~/.dshlauncher` directory SHALL remain unchanged.

#### Scenario: Existing Launcher user installs the renamed application

- **WHEN** an existing user starts DSHKer Launcher
- **THEN** the window and product pages show DSHKer Launcher
- **AND** the application continues to use the existing Launcher-owned state and native DSH ownership boundary

### Requirement: Version management uses three distinct tabs

The Version management page SHALL provide three tabs in this order: Core, Extensions, and Install extension. Core SHALL contain the existing explicit DSH clone, seed import, revision-switch, and version-list controls. Extensions SHALL show the actual native DSH profile installation result rather than treating Launcher-downloaded sources as a second installation list. Install extension SHALL identify the catalog source and show an explicit empty state when no authoritative catalog records are available.

#### Scenario: User opens installed extensions

- **WHEN** the user selects the Extensions tab
- **THEN** the launcher reads the native `web` profile and offers a refresh action for that result
- **AND** it does not display cached Launcher source directories as installed extensions

#### Scenario: User opens extension installation

- **WHEN** the user selects the Install extension tab
- **THEN** the launcher identifies the registered preset or extension-catalog source directory
- **AND** an explicit user-triggered install is the only path that changes the profile

### Requirement: Version-list refresh feedback is shared and visible

Each user-triggered Refresh control in Core, Extensions, and Install extension SHALL show one shared indeterminate status track while its corresponding authoritative refresh is pending. The track SHALL use the full available status-bar width without claiming a measured completion percentage. On completion or error, it SHALL return to the ordinary status information.

The three tabs SHALL use one consistent version-management workspace: a compact tab-specific scope line above the content and one shared tab-strip action area for list refresh. Core branch selection SHALL remain with the displayed Core scope. Batch install and uninstall actions SHALL remain with their respective tables. Install extension SHALL expose Git and ZIP-source install commands beside Refresh rather than as persistent controls above the list; a selected ZIP SHALL be extracted below the Launcher-managed plugins root before DSH installs it. Catalog descriptions SHALL remain fully readable in the list. List-shaped information SHALL remain in the common bordered table plane; each tab MAY add task-specific controls without moving Refresh into that content plane.

The Install extension catalog SHALL place its complete category filter list in a persistent vertical sidebar beside the results table. The category list MAY scroll vertically when needed, but SHALL NOT require horizontal tag-strip scrolling. The category rail SHALL share the dark workspace canvas with the result table and use a quiet divider plus selected-state indicator instead of a separately filled card. Search remains above the category-and-results workspace; catalog provenance is supporting text beneath that search rather than a competing line below the tab strip; selecting a category preserves the current search text and filters the result table.

#### Scenario: User refreshes any version-management list

- **WHEN** the user invokes the Core, Extensions, or Install extension refresh control
- **THEN** the status bar identifies the pending list and shows the shared indeterminate track for that operation
- **AND** it returns to ordinary status only after the corresponding refresh settles

### Requirement: Plugin management materializes controlled sources through the standard DSH CLI forwarder

The Extensions view SHALL read the native `web` profile manifest read-only and distinguish in-box template bundles (`default`) from installed dependencies (`user-installed`). It SHALL group companion runtime and settings packages from one source into one extension row, while showing the required DSH base and Web app bundles separately with no uninstall control. Its action group SHALL be its second table column. The Install extension view SHALL offer explicit Git HTTPS and native-selected ZIP-package sources. Install and uninstall SHALL be named typed operations that materialize each source under the Launcher-controlled plugins directory, then run the standard `dsh plugin --profile web add/remove` forwarder in the Launcher-owned Harness checkout. For each Git-managed plugin, the Extensions view SHALL show its persisted current commit and expose an update action. An explicit Refresh SHALL fetch each managed source branch and disable Update when no newer commit exists. An unrecorded local GitHub plugin SHALL show a separate Manage action and no Update action; Manage SHALL first derive the checkout's selected branch and package-relative path, clone that exact package source to the Launcher root, then forward the normal DSH add command before it records the source. The Manage action SHALL disappear after management succeeds. Update SHALL fetch and select the declared source branch, persist its exact resulting commit, then run `dsh plugin --profile web update <package>` for that package. If the Git remote cannot be resolved, the source column SHALL show `local`. The Launcher SHALL NOT write the profile manifest, its node_modules, or the bundles list directly. All three actions SHALL be blocked while a Launcher-started DSH Web process is running.

#### Scenario: User installs a curated plugin

- **WHEN** the user triggers install for one Git or ZIP-package source
- **THEN** the launcher materializes a source below `~/.dshlauncher/plugins` and runs `dsh plugin --profile web add file:<managed-source>` in the Harness checkout
- **AND** the refreshed Extensions list reports the plugin as user-installed

#### Scenario: User uninstalls a plugin

- **WHEN** the user triggers uninstall for a user-installed plugin with a Launcher source record
- **THEN** the launcher runs `dsh plugin --profile web remove <name> --config.offline=true` and reconciles the layer list only through that CLI
- **AND** it removes only the mapped Launcher source after DSH succeeds, while in-box template bundles show no uninstall action
- **AND** a non-exiting DSH command is terminated as one bounded process tree and reported as a failed operation rather than leaving the view pending indefinitely

#### Scenario: User updates a Git-managed plugin

- **WHEN** the user selects update for a user-installed plugin with a managed Git source record
- **THEN** the Extensions view retains that source's current commit and shows the updated exact commit after the fetch
- **AND** the Launcher reconciles only that package through the DSH plugin forwarder
- **AND** a local-copy plugin, a non-GitHub source, and an unrecorded native plugin do not show an update action

#### Scenario: User moves an existing local GitHub extension under management

- **WHEN** the user chooses manage and update for an installed extension whose every package resolves to a local GitHub checkout
- **THEN** the Launcher clones each exact current branch and package child into `~/.dshlauncher/plugins` and forwards DSH's add command for each package
- **AND** the refreshed Extensions list still has one row from the native profile, now with the persisted managed Git revision

### Requirement: Core view exposes immutable revision state

The Harness view SHALL show the selected remote, observed branch/tag/commit, exact SHA, worktree verification, retained versions, active state, rewritten-ref observation, and explicit switch or rollback actions. It SHALL distinguish an observed ref update from activation of a new SHA.

#### Scenario: A branch advances after activation

- **WHEN** fetch observes the selected branch at a new SHA
- **THEN** the view keeps the active worktree identity visible
- **AND** it presents the new SHA as an explicit candidate rather than switching automatically

#### Scenario: Worktree is blocked

- **WHEN** verification detects a dirty, tampered, or active worktree condition
- **THEN** the view shows the condition and blocks unsafe actions
- **AND** it does not offer an automatic reset or cleanup action

### Requirement: Settings separates DSH and Launcher ownership views

The launcher SHALL not expose an Advanced options route. Settings SHALL provide DSH settings and Launcher settings tabs. DSH settings SHALL expose only Launcher-forwarded DSH Web runtime options, including the requested launch port, and SHALL state that native `~/.dsh` remains DSH-owned. Launcher settings SHALL contain appearance, interface-language, and Launcher-managed directory and workspace controls. The launcher SHALL present native Harness-home status as external read-only ownership and SHALL not provide Launcher controls to migrate, reset, clear, or recreate it.

#### Scenario: User opens Launcher settings

- **WHEN** the user needs to inspect Launcher-owned roots, workspaces, or toolchains
- **THEN** the launcher presents the applicable directory and workspace controls under the Launcher settings tab
- **AND** it does not surface them as first-run launch choices

#### Scenario: User opens DSH settings

- **WHEN** the user needs to choose the DSH Web port requested at launch
- **THEN** the launcher presents the port control under the DSH settings tab
- **AND** it states that the setting is forwarded at launch and does not mutate native `~/.dsh`

#### Scenario: User inspects native Harness-home status

- **WHEN** the launcher presents information about native Harness persistence
- **THEN** it states that the home is resolved by Harness and is outside Launcher management
- **AND** it presents no mutation action for that home

### Requirement: Controller and Run remain separate surfaces

The Launch and Controller footers SHALL show valid start or stop controls for the Launcher-created DSH Web child. A running child SHALL leave both controls enabled and change the action to stop. The Controller view SHALL show live DSH Web output and durable log-file controls. It SHALL also record Launcher-driven activity — core update, version switch, plugin install/update/remove/manage, and bundled first-run preparation — as launcher-marked console steps beside the streamed output of the Git and pnpm children those steps run, and SHALL record each operation's failure reason. Long-running Git steps SHALL request Git's own progress (`--progress`) so percentage output streams even while piped, and a step that stays silent on the console SHALL re-assert itself with an elapsed heartbeat rather than an unchanging feed. While a version update or switch runs, the statusbar SHALL render a determinate step-position fill that advances at real step boundaries, with the step position and elapsed time in its text, so progress remains visible when animation is disabled by reduced-motion preferences. Console entries SHALL be pushed to the renderer as they are appended rather than waiting for a periodic state read. Retained console output SHALL stay visible while the Harness checkout is preparing, missing, or invalid, presented beside the readiness reason instead of being replaced by an empty state, and a new launch SHALL not clear earlier operation output. It SHALL provide a log-only contextual copy action that copies a selected excerpt or the invoked log row. It SHALL not expose Launcher-internal command-line arguments as a separate summary card. Its action SHALL use the same persistent footer treatment as the Launch action. Runtime observation refreshes SHALL not assert the user-action busy state or animate the active route. The Run view SHALL provide a tab strip that can add and switch independent local DSH Web pages. Its loopback Web guests SHALL offer a native contextual menu limited to back, forward, reload, cut, copy, paste, and select-all; it SHALL not offer developer tools, external navigation, or unrestricted guest capabilities. When a guest requests an HTTP(S) target outside loopback, the Launcher SHALL refuse the guest window or navigation and hand that user-clicked target to the system browser; non-HTTP(S) schemes SHALL remain refused. It SHALL not treat a browser tab as proof that the DSH child process is ready.

#### Scenario: User runs an update or plugin operation without starting DSH Web

- **WHEN** the user updates, switches, or installs the core or a plugin while DSH Web is not running
- **THEN** the Console records each Launcher operation step and its child process output as it happens
- **AND** a failed operation leaves its failure reason in the Console beside the steps that preceded it

#### Scenario: Harness is not ready while Console output exists

- **WHEN** the Console holds retained output and the Harness checkout reports preparing, missing, or invalid
- **THEN** the Console keeps rendering that output beside the readiness reason
- **AND** it does not replace the output with a not-ready empty state

#### Scenario: User watches operation output from another route

- **WHEN** the user accepts a Launcher-owned operation or launch from any route
- **THEN** a shell-level read-only console tail opens automatically from the status bar surface so its progress and failure context are immediately visible
- **AND** if the user closes the tail while the operation remains in flight, it stays closed until a later operation is accepted
- **AND** console entries that arrive without a newly accepted operation advertise unseen output with a badge instead of opening by themselves
- **AND** the tail renders only the newest bounded slice, hands off to the full Console route, collapses on Escape, and stays below transient error toasts

### Requirement: Console text color represents severity rather than output stream

The Controller and console drawer SHALL share normal-green and error-red text presentation. Standard error SHALL NOT by itself mean an error. Explicit DSH and common CLI error levels, exception headers, compiler error diagnostics, and Launcher operation failures SHALL render red; ordinary progress, commands, information, and warning-level records SHALL remain green. Explicit log levels SHALL take precedence over severity words quoted in their messages. Mixed multiline fragments SHALL be styled per line without changing original text, timestamps, stream identity, sequence, copy, export, or feed retention. Color SHALL NOT change runtime readiness or failure state.

#### Scenario: Normal output is written to standard error

- **WHEN** DSH information, Git progress, or dependency-install progress arrives on standard error
- **THEN** both console surfaces render its text green and retain the standard-error source label

#### Scenario: One fragment includes normal and error lines

- **WHEN** a fragment includes information followed by an explicit error and then normal progress
- **THEN** only the error and its following stack frames are red in both surfaces
- **AND** the displayed and copied text retain the original content and order

### Requirement: Run page renders the guest at an explicit page zoom

The Run page SHALL provide page zoom steps of exactly 80, 90, 100, 110, 125, 150, 175, and 200 percent. Its toolbar SHALL place decrease, current-value, and increase controls beside the address field. `Cmd`/`Ctrl` plus `+` or `-` SHALL select the next supported step, and `Cmd`/`Ctrl` plus `0` SHALL select 100 percent, whether focus is in trusted Launcher chrome or the attached loopback guest. The toolbar SHALL show the effective guest value and disable only the unavailable endpoint action. A newly created preferences record SHALL start at 100 percent; the Launcher SHALL NOT adopt a page zoom stored by Chrome or infer one from device-pixel ratio.

The guest SHALL fill the Run canvas below one toolbar divider without a decorative page margin, card border, or rounded clipping. Neither the guest nor its Launcher container chain SHALL alter the page through CSS `filter`, `opacity`, `transform`, or `zoom`. Page zoom SHALL remain independent from host and guest device-pixel ratio: crossing between displays SHALL refresh rendering observations but SHALL NOT change the selected zoom or force a device scale factor.

#### Scenario: User changes the Run page zoom

- **WHEN** the user selects a toolbar zoom action or a documented keyboard accelerator
- **THEN** Electron applies the corresponding supported page zoom to the attached guest and synchronizes the toolbar with the effective value
- **AND** every tab attached during the same Launcher session uses the selected Launcher preference
- **AND** reset selects exactly 100 percent rather than a display-derived or Chrome-derived value

#### Scenario: Window crosses displays with different scale factors

- **WHEN** the Run window moves to a display whose device-pixel ratio, scale factor, or color space differs
- **THEN** the Launcher refreshes its rendering observations and allows Chromium to rasterize for that display
- **AND** it leaves the selected page zoom unchanged
- **AND** it does not pass a forced device-scale-factor switch

### Requirement: Run rendering diagnostics are copyable and secret-free

The Run page SHALL expose a copyable rendering observation containing host device-pixel ratio, guest device-pixel ratio, effective guest zoom factor, guest `visualViewport.scale`, Electron version, Chromium version, current display color space, and GPU compositing status. An unavailable observation SHALL be identified explicitly rather than replaced with a guessed value. The diagnostic payload SHALL NOT contain the guest URL, query, cookies, storage values, request headers, credentials, or tokens, and SHALL NOT grant developer-tools, arbitrary script, or unrestricted guest capabilities.

#### Scenario: User copies Run rendering information

- **WHEN** the user invokes the rendering-information copy action for an attached guest
- **THEN** the copied text identifies each available renderer, display, and compositing observation
- **AND** an unavailable field is represented as an explicit unavailable state
- **AND** no URL, cookie, storage, request-header, credential, or token value is read or copied

### Requirement: Core version switching reuses the current checkout

The Launcher Core experience SHALL check out selected revisions in its existing directory and reuse its local dependencies. New installations SHALL use the bundled repository. An installation upgraded from per-version directories SHALL reuse its active linked worktree at its existing path. The Launcher SHALL preserve local branches, reject tracked changes, and refuse to overwrite colliding untracked or ignored files. It SHALL verify that the core reports no live child, hold launch and version mutation mutually exclusive, and write an atomic preparation record before mutating the checkout. It SHALL mark the exact HEAD ready only after the locked install, build, profile reconciliation, and readiness and compatibility checks succeed.

#### Scenario: User switches to a new commit

- **WHEN** the user selects a commit, branch, or the latest origin/master update
- **THEN** the Launcher verifies the commit against origin/master for listed commit and tag selections or the target fetched branch tip for branch selections
- **AND** it checks out that commit, installs dependencies, builds, and reconciles the web profile in the same directory
- **AND** it marks that commit launchable only after every step succeeds

#### Scenario: Preparation fails or is interrupted

- **WHEN** preparation stops before the verified version is activated
- **THEN** the version list remains available while launch and plugin mutations are blocked
- **AND** the user can retry the same revision in the same directory

#### Scenario: User starts the controller process

- **WHEN** the user starts a managed DSH worktree from Controller
- **THEN** the view reflects only the child lifecycle state confirmed by the trusted core
- **AND** it exposes the exact managed revision that owns the process

#### Scenario: User starts again after stopping the controller process

- **WHEN** the user stops DSH Web and an older asynchronous runtime observation returns afterward
- **THEN** the older observation is ignored rather than restoring a running state
- **AND** a subsequent start is admitted once the trusted core has confirmed the child stopped

#### Scenario: User opens a Run page

- **WHEN** the user navigates to the Run route after Launcher has started DSH Web
- **THEN** the view opens a tab at the announced loopback address immediately
- **AND** a new tab is auto-opened at the same address when the runtime starts, so the Run route is never empty while the child is running
- **AND** a failed page load does not alter controller lifecycle state or substitute another version

#### Scenario: User opens a Run-page context menu

- **WHEN** the user right-clicks inside an attached loopback DSH Web guest
- **THEN** the launcher shows only the native navigation and editing actions for that guest
- **AND** it does not expose developer tools, arbitrary external navigation, or a separate Electron guest capability

#### Scenario: User clicks an external link inside a Run guest

- **WHEN** a loopback DSH Web guest requests an HTTP(S) window or navigation outside loopback
- **THEN** the guest window or navigation is refused
- **AND** the Launcher hands the target to the system browser
- **AND** non-HTTP(S) schemes never reach the system browser

### Requirement: Asynchronous product states remain accessible

All Launcher surfaces SHALL provide distinguishable loading, empty, progress, success, cancellation, blocked, error, and stale-generation states. User-visible copy SHALL be locale-owned, keyboard navigation and focus SHALL remain usable, and long paths, refs, and SHA values SHALL not obscure the associated action or state.

#### Scenario: Earlier operation completes after selection changes

- **WHEN** an older clone, validation, or lifecycle operation completes after the user selected another workspace or generation
- **THEN** the launcher ignores or labels the stale result
- **AND** it does not overwrite the newer selection state

### Requirement: Launch home groups related information into three cards

The launch home SHALL show version, project/open-source information, and live Launcher update status as three ordered peer cards below the hero. At widths of 980px or less, the cards SHALL stack in the same order. Missing or preparing Harness state SHALL not hide the other cards. The selected commit SHALL display a 12-character summary with its full value retained in the title and accessible label; installer names SHALL wrap inside their card. Existing update checking, retry and download operations SHALL remain authoritative, and the UI SHALL not fabricate release notes absent from the update contract.

#### Scenario: Desktop has sufficient width

- **WHEN** the Launcher window is wider than 980px
- **THEN** version, project and update cards appear side by side without overflow
- **AND** the start action remains in the persistent route footer

#### Scenario: Compact window or unavailable Harness

- **WHEN** the window is compact or the Harness is not ready
- **THEN** responsive cards retain their order and the version card retains its recovery action
- **AND** project information and Launcher update state remain available
