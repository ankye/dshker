## Context

See [proposal.md](proposal.md) for the motivation. DSHKer Launcher (repository `dsh-launcher`) is an independent Electron, Vite, Vue, and TypeScript product. It manages DeepSeek Harness source revisions but does not embed Harness source or load Harness packages inside Electron's main or renderer processes.

DeepSeek Harness already resolves its native home from an inherited non-empty `DSH_HOME` or, otherwise, `~/.dsh`. That location contains Harness-owned durable state and must remain stable when the launcher selects a different Git revision. The launcher therefore cannot make a per-worktree `.dsh`, derive a replacement home, or migrate native Harness state.

This change requires no DeepSeek Harness modification. Harness ships no `desktop` application profile, descriptor parser, or child IPC counterpart, so the launcher starts the ordinary built `dsh web --no-open` command and connects to the loopback URL that process announces. The launcher does not share runtime classes with Harness or substitute a different application entry point.

## Goals / Non-Goals

**Goals:**

- Start with product-owned default storage; require no directory choices before cloning or opening a Harness workspace.
- Clone a user-selected Harness remote, resolve a selected branch, tag, or commit to an immutable SHA, and run only the resulting detached worktree.
- Reuse the native Harness home across branch and version changes without the launcher reading or changing it.
- Keep managed source and Launcher settings separate while using DSH's own profile, plugin, and Agent directories.
- Require explicit Git, Node.js, and pnpm identities, and treat only the child's own announced startup URL as readiness.
- Keep operating-system authority in the trusted core — child processes, credentials, Git, and the filesystem — and expose a narrow, typed renderer API through the shell. The shell keeps the window, native dialogs, the guest surface, and the renderer-facing typed API, and proxies named operations to the core.
- Use one Launcher version identity and expose higher stable GitHub Releases as an optional manual download.

**Non-Goals:**

- Reimplement Harness Session, settings, credentials, workspace, terminal, approval, question, or plugin semantics in the launcher.
- Change, migrate, clear, copy, create, or select a native Harness home.
- Mutate an unmanaged checkout; the launcher only creates and mutates its own mirror and worktrees.
- Search `PATH`, use a global `dsh`, substitute a tool, select a different ref, or use loopback Web or SDK transport as a fallback.
- Automatically delete retained worktrees or plugin/configuration generations.
- Download, install, replace, or restart the Launcher automatically.

## Decisions

### Decision: Defaults remove first-run directory setup

The Launcher creates its private roots under the platform application-data directory on first use. It does not show a four-directory setup flow. Harness mirrors and worktrees live under the default Harness root; internal launch records live under default Launcher Settings. Settings storage is the one explicitly relocatable Launcher location.

| Root | Launcher-owned contents | Excluded contents |
| --- | --- | --- |
| Harness | managed mirrors, exact-SHA worktrees, build artifacts, operation records | configuration, plugins, Launcher settings, native Harness home |
| Plugins | Launcher-managed plugin source copies, Git clones, and their package-to-source records | Harness source, Launcher settings |
| Configuration | non-secret launch policy | source, Launcher settings, native Harness home |
| Settings | Launcher registry, installation catalog, preferences, diagnostic references | source, plugins, configuration, native Harness home |

The platform bootstrap locator contains only the Launcher Settings location. Relocation rejects a filesystem root, a user home, a symbolic-link or junction escape, a root overlap, a `.dsh` path segment, and any path equal to, above, or below the resolved native Harness home.

Alternative considered: derive an additional runtime root and put `.dsh` beneath it. Rejected because version changes would create divergent Harness identities and contradict normal `DSH_HOME` resolution.

### Decision: Display name changes without changing persistent identities

The product is displayed as DSHKer Launcher in the application window, installer, documentation, release artifacts, and fixed source link. The existing `dsh-launcher` app id, bundle id, IPC channel namespace, local preference keys, resource names, and `~/.dshlauncher` directory remain stable. Renaming any of those persistent identifiers would split existing user state or require an explicit migration, which is outside this display-name change.

### Decision: One package version drives publishing and update discovery

The root `package.json` is the only Launcher version source. Shared application metadata imports that value, Electron Builder expands it into installer names, release metadata verifies it, and the tag workflow requires the exact stable tag `v${package.json.version}` before either platform package is eligible for publication. The workflow publishes only after its macOS arm64 and Windows x64 jobs succeed. Its `contents: write` job downloads those two named artifacts, requires one installer per platform, verifies each installer against its platform manifest and checksum, emits one combined installer checksum file, keeps platform-named manifests, and creates a public latest GitHub Release without replacing an existing Release. Pushes to `main` and manual dispatches remain Actions-artifact builds and never publish.

Electron main alone reads the fixed `https://api.github.com/repos/ankye/dshker/releases/latest` endpoint. It rejects draft or prerelease data, a tag that is not a stable semantic version, a tag/version mismatch, a missing or malformed required field, and a non-HTTPS GitHub release or asset URL. It compares semantic versions, never lexical strings. The update state is exactly `idle`, `checking`, `up-to-date`, `update-available`, or `failed`; an older or equal stable release is `up-to-date`, not an available update.

Platform selection is exact: macOS arm64 requires one DMG asset with the current package naming identity, and Windows x64 requires one EXE asset with that identity. A missing asset, duplicate match, unsupported platform or architecture, unavailable public Release, or network/protocol failure becomes a typed `failed` state. The Launcher does not select another architecture, another operating system, an Actions artifact, a browser page, or a stale cached response as a substitute.

Startup schedules one non-blocking check after the main window is usable. Only `update-available` creates a passive startup notice; a startup failure does not open a dialog or obscure the current page. Launcher Settings exposes the current state, last successful observation, explicit retry, and the exact version and asset name when an update is available. The renderer can request only the named check and download actions; it never supplies a repository, endpoint, URL, or destination. Electron main downloads the exact retained HTTPS asset to `app.getPath('downloads')`, publishes typed byte progress, and leaves manual installation to the user. Release bodies use explicit `### ... (zh-CN)` and `### ... (en-US)` sections; the renderer selects the active section and shows no notes when the selected section is absent.

Current installers are unsigned. The public Release and Settings copy identify in-app download and manual installation; no `electron-updater` path, background replacement, silent restart, or macOS auto-install is enabled. Signing and notarization must exist before a later change can consider native automatic installation.

Alternative considered: publish Actions artifact URLs as the update feed. Rejected because artifacts expire, require workflow-specific navigation, and do not provide the stable latest-release identity the application validates.

Alternative considered: let the renderer fetch GitHub or submit a download URL. Rejected because it would grant mutable network and external-navigation authority beyond the fixed product repository.

### Decision: Native Harness home remains external and unchanged

At child spawn, the launcher passes no private descriptor input. It does not set, clear, override, translate, inspect, or migrate `DSH_HOME`. The child inherits normal Harness resolution: a valid inherited `DSH_HOME`, otherwise `~/.dsh`.

Changing a branch, tag, or commit changes the selected managed worktree only. If that revision cannot safely use the existing native state, preflight or the child reports the incompatibility and the launcher blocks readiness. It does not create a fresh home, switch to another revision, or repair state automatically.

Alternative considered: use one home per worktree. Rejected because it would force users to configure each branch again and would make branch switching silently alter durable Harness identity.

### Decision: Managed Git uses one mirror and immutable worktrees

For a selected remote, the launcher creates its own managed mirror under the Harness root. A user-selected branch, tag, or commit is resolved from that mirror to one exact SHA. The launcher materializes a detached worktree for that SHA and records the observed ref separately as display and update metadata.

Ref updates never rewrite an active worktree. A rewritten branch or tag remains a visible observation; moving to its new SHA requires explicit selection. Unmanaged repositories can be inspected only through a separately granted read-only capability and are never checked out, reset, cleaned, rebased, stashed, pulled, or used as launcher mirror storage.

### Decision: The Launcher Core page reuses the active checkout

The bundled Launcher Core has one fixed working directory across all of its branch, tag, and commit selections. A new installation builds the primary repository directly. An existing two-field activation record continues to identify its linked worktree. On the first explicit switch, that worktree's original path becomes a stable anchor, preserving its existing dependency links on macOS and Windows. The workspace-managed installation API retains its separate exact-SHA worktree contract.

The Core page pins the exact selected commit in detached HEAD and records the selected branch name as display metadata. Refresh branches reads branch tips with `git ls-remote` without receiving a Git pack. Update fetches only master and lets Git auto-follow tags whose targets are present. No operation unconditionally fetches all tags. The stable and development rows show locally available master history. An explicit branch selection fetches only that branch when its advertised tip differs from its cached remote-tracking SHA. The selected SHA must still match the fetched tip. Selecting a cached commit or matching cached branch uses local Git operations.

Before mutation, the Launcher verifies the checkout's Git identity, unchanged active HEAD, a clean tracked/index state, and that the core's runtime subject is stopped or absent. Git refuses to overwrite a colliding untracked or ignored file. The Launcher keeps the checkout and available dependencies in place, then performs the locked install, build, profile reconciliation, and readiness and compatibility checks. It stores `preparing` before mutation and atomically writes `ready` after validation of the exact HEAD. Failure or interruption leaves the explicit retry available on the version page and blocks launch and plugin mutation. There is no automatic restore, alternate checkout, or cleanup of older version directories.

### Decision: Managed operations have one main-process owner

The main process admits at most one Harness or plugin mutation at a time. A second request receives the existing typed `runtime.operation_in_progress` error before it can touch the repository, profile, or active-version pointer. First-run bundled checkout preparation blocks these mutations and remains visible as active work. Starting DSH Web and switching its version are mutually exclusive. A version switch keeps the operation active until version preparation and the final record write complete.

Every created application window receives its own close handler and becomes the tray's current window. During an active operation, close is prevented; the window hides only when a tray exists, and stays visible when tray creation failed. macOS Dock reactivation rebinds the recreated window. `window-all-closed` considers the tray usable only when its icon was actually created.

Alternative considered: maintain a mutable clone and switch branches in place. Rejected because a branch update can alter the running source and makes rollback and ownership hard to prove.

### Decision: External executables are explicit identities

The user selects Git, Node.js, and pnpm with native file selection. Electron main canonicalizes each selected executable, probes it directly without a shell, records the required version identity, and rechecks that identity before use.

Git is required for remote and worktree operations. Node.js must satisfy the selected worktree's declared `engines.node`; pnpm must match its declared `packageManager` and use the selected lockfile. The launcher supplies an explicit working directory and controlled environment to every invocation. A missing declaration, mismatched version, changed executable, unavailable tool, or unexpected output blocks the operation without substitution.

Alternative considered: use `PATH`, Electron's Node runtime, Corepack, npm, or a system pnpm. Rejected because the same workspace could execute a different tool after a restart and failures would be hidden.

### Decision: DSH owns desktop plugins and Agent presets

Because the launcher starts the ordinary `web` profile, the profile it reads is the normal `$DSH_HOME/profiles/web` profile. `dsh plugin --profile web add <package>` remains the only plugin installation route, so the same profile manifest and `node_modules` are visible to terminal and Launcher-started runs. Authored Agent presets remain in `$DSH_HOME/.agent-presets`.

Before invoking that command, the Launcher copies a native-selected local directory or clones an HTTPS Git source below `~/.dshlauncher/plugins/managed-sources`. GitHub catalog tree URLs clone their repository and select the named package child directory. `sources.json` in that directory maps an installed package name to its exact owned source root. Git entries also record the declared clone URL, branch, package path, checked-out commit, and the result of their latest explicit source refresh. The Extensions list reads only `$DSH_HOME/profiles/web` for installed entries; the Launcher source cache is never a second installed-plugin list. It groups companion runtime and settings packages from one source as one extension, and shows the two mandatory standard Web bundles separately without uninstall controls. The Refresh action fetches managed source branches and disables Update when no newer commit exists. For an old `file:` dependency that resolves to a local GitHub checkout, a separate explicit Manage action derives its current branch and package-relative path, clones that exact source into the managed root, and forwards `dsh plugin --profile web add` before recording it. Before that succeeds, Update is not shown; Manage disappears after management succeeds. Later updates fetch the recorded branch, detach to the fetched commit, persist that revision, and forward `pnpm update <package>` through DSH. The profile therefore contains only a managed `file:` path, and successful DSH removal precedes removal of that mapped root. A source-map failure after DSH has accepted a path retains the source rather than leaving the native profile with a dangling dependency.

The Harness root contains the selected exact worktree, while the Settings root keeps Launcher catalog and preference records. A plugin or configuration generation is bound to the SHA it was prepared for. The launcher switches generations only after the child has stopped and preflight succeeds; it never lets one revision silently write another revision's generation.

The Launcher does not directly write either DSH-owned location. It may show their paths and read the selected profile, but DSH keeps its own format and lifecycle.

### Decision: Launch uses the standard `dsh web` command and its announced URL

The launcher starts the registered Node executable with the selected worktree's built `apps/cli/lib/bin.js` as `dsh web --no-open`, using the selected worktree as cwd. It passes no private descriptor and adds no profile flag, because the ordinary `web` profile is the only one this change can rely on.

Readiness comes from the child's own startup line, which prints the canonical loopback URL and may embed a session credential. The launcher parses exactly that URL, accepts it only when its scheme is http(s) and its host is loopback, and preserves it unmodified for the run page. Until that line appears the runtime stays `starting`; a successful spawn is not readiness.

The launcher never predicts the port. `dsh web` selects its own, and a guessed `127.0.0.1:3080` would both miss a non-default port and drop the credential, so a rebuilt address is rejected outright.

Alternative considered: a descriptor-bound, generation-fenced private child IPC handshake. It proves more — that the expected worktree, profile, and descriptor became active — but it requires a Harness-side `desktop` profile, descriptor parser, and IPC counterpart that do not exist, and the proposal forbids changing Harness in this change. Implementing it belongs to a separate change that owns both repositories; this change carries no unwired bridge scaffolding.

Alternative considered: HTTP polling of a guessed port. Rejected because it cannot distinguish this launcher's child from an unrelated local server and cannot recover the session credential.

### Decision: Electron process boundaries remain narrow

The renderer runs from the trusted `dsh-app://` origin with context isolation and sandboxing. Preload exposes named typed operations only. Electron main validates sender, workspace, root, executable, and runtime-generation identities, owns native dialogs, and never accepts renderer-provided arbitrary paths or commands. Child processes belong to the trusted core, which the shell reaches only through its typed proxy.

The accepted child runtime is the only source of Harness client traffic. Bridge streams and lifecycle events are generation-fenced; a stopped or crashed child cannot affect a new runtime. Physical transport, protocol failure, and Harness business failure remain distinct user-visible states.

### Decision: Run-page zoom is explicit and independent from display scale

The Run page exposes page zoom as one selected value from `80`, `90`, `100`, `110`, `125`, `150`, `175`, and `200` percent. The browser toolbar provides decrease, current-value, and increase controls, while `Cmd`/`Ctrl` plus `+`, `-`, or `0` supplies the corresponding guest keyboard actions. Reset selects `100` percent. Electron main applies the selected page zoom to every attached Run guest and reports the effective guest zoom back to the toolbar; it does not derive page zoom from device scale factor, move it when a window crosses displays, or force Chromium's device scale factor.

The selected value is Launcher state. It is stored as a strictly versioned record at `dsh-launcher/runtime-browser-preferences.json` below the currently registered Settings root. Only an absent file creates the initial `100` percent record. An unsupported version, unknown field, missing field, malformed value, or value outside the fixed set blocks the Run browser preference capability with a typed persistence error; the Launcher does not substitute `100` or another nearby value.

The guest fills the browser canvas below a single toolbar divider. Its element and container chain do not apply CSS `filter`, `opacity`, `transform`, or `zoom`, and the canvas has no decorative page margin, card border, or rounded clipping. Display metric changes trigger a fresh observation only; they never change the selected page zoom.

Run-page rendering diagnostics are an explicit, copyable observation rather than a rendering override. The observation contains host and guest device-pixel ratios, effective guest zoom factor, `visualViewport.scale`, Electron and Chromium versions, the current display color space, and GPU compositing status. It excludes the guest URL, query, cookies, storage, request headers, credentials, and token values. The guest's `before-input-event` path recognizes only the documented zoom accelerators and grants no arbitrary guest keyboard, navigation, script, or developer-tools authority.

Current comparison evidence shows Chrome has a persisted `125` percent page zoom for `127.0.0.1`, while the current Launcher guest is at `100` percent. The first correction is therefore to make zoom explicit and compare the same page at the same zoom. Migration from `<webview>` to `WebContentsView` remains a separate evidence-driven decision: it is considered only if a controlled same-URL, same-size, same-zoom comparison shows a guest-specific rendering defect after zoom is aligned.

## Risks / Trade-offs

- [A Harness revision cannot use the stable native home] → block readiness with the reported incompatibility; never create or migrate a replacement home.
- [A branch or tag moves after observation] → retain the old immutable worktree and require explicit selection of the newly resolved SHA.
- [A selected executable changes after registration] → revalidate its canonical identity and block the operation.
- [A child crashes during a request] → withdraw its generation, retain bounded diagnostics, report potentially lost process-local work, and require user action plus new preflight.
- [A root becomes unreadable or changes identity] → enter an explicit blocked or recovery state without guessing a replacement path.
- [A user compares Chrome and Run at different persisted page zoom values] → expose and align the exact zoom values before attributing the difference to DPR, GPU, or the guest architecture.
- [A window moves to a display with another scale factor or color space] → recollect rendering diagnostics and let Chromium re-rasterize at the display scale without changing the user's page zoom.
- [GitHub is unreachable or has no public latest Release] → retain a typed failed state for Settings retry and do not interrupt startup or substitute another feed.
- [A Release contains no exact asset or multiple matching assets] → reject the update observation and require a corrected Release instead of guessing which installer is safe.
- [Unsigned packages trigger operating-system warnings] → state that installation is manual, publish installer checksums and per-platform manifests, and defer automatic installation until signing and macOS notarization are available.

## Migration Plan

This is a pre-release format replacement. The launcher accepts only the four-root registry formats defined by this change. A persisted record that describes an unrecognized role, a launcher-managed `.dsh`, an unknown field, or an unsupported version is rejected and requires explicit fresh Launcher-root registration. Native Harness state is never part of that migration and remains untouched.

## Hidden sidebar controls clearance (2026-09-07, superseded)

Before the statusbar migration, only the hidden sidebar overlaid the Run guest. Its two floating controls shared a 4rem upward offset, preserving the 2.5rem button size and 0.5rem gap. This historical clearance is superseded: the sidebar presentation and command-line controls now live in the status bar, so no hidden-state offset or floating rail remains. No guest layout, zoom, IPC, or persistence changes are involved.

## Console severity presentation (2026-09-07)

The renderer owns one shared console-text component and pure line classifier. It keeps the source stream as metadata, never interprets stderr as an error, and colors normal text green and recognized error diagnostics red. Explicit log levels win over message prose. Styling preserves raw text and line endings; neither the IPC contract nor durable logs change. Mixed chunks keep independent line colors; stack frames following an error within that fragment remain red. Transport fragments without a complete level are not claimed to carry an inferred severity. Native visual acceptance is tracked separately from classifier/component tests.

## Windows pnpm compatibility repair (2026-09-07)

The existing Launcher pnpm path reads the selected Windows CMD shim target instead of assuming a relative layout. It follows shim symlinks, preserves PATH precedence, checks PNPM_HOME and named npm/Scoop/Node installation locations for GUI startup, and uses an absolute Node executable. Native pnpm.exe needs no JS entry. Missing tools produce a typed failure before spawn. macOS, renderer capabilities, and managed roots are unchanged.

## Launch home three-column layout (2026-09-07)

Below the retained hero, three peer cards show the selected Harness version, project/open-source information, and Launcher update status in that order. Wide windows use a 0.9:1.1:1 grid with existing spacing/surface tokens; windows at 980px or narrower stack the cards. The commit displays a 12-character summary, with its full value in a title and accessible label. Existing missing/preparing/retry states remain in the version column, while project and update information remain available independently. The shared update card supplies authoritative version/check/download state; the current protocol has no announcement body, so none is invented. Existing Settings title/description remain the defaults. The persistent launch footer stays outside the scroller. The approved otter workbench background replaces the old hero image, orbit and corner icon. The approved otter icon replaces the shared launcher PNG used by the sidebar, development window/Dock and electron-builder icon configuration. The hero artwork is fitted by height on the right without cropping the mascot; a dark overlay protects title contrast in compact windows.

Visual acceptance: three non-overlapping cards below the hero at 1240x820 and 1600x1000; single column at 760x560; wrapped long hashes and installer names; route footer always outside content scroll. Preserve keyboard actions and Chinese/English labels. No new animation, IPC or persistent data.

## Launch home visual refinement (2026-09-07)

Direction: a quiet daily-use desktop workspace, not a promotional landing page. Preserve the approved otter art, three-card topology, existing theme tokens and mouse/keyboard actions. Composition variance is low, motion is none, and density is moderate. The primary attention order is artwork/short welcome line, selected version, persistent start action; open-source and update actions remain secondary.

Hero title changes from a 48px repeated product name to a short localized welcome line at 24–30px/600 with a 10px letter-spaced brand label and 13px supporting text. Hero height is 208px (160px on short windows). Card surfaces mix existing raised/background colors, soften outline contrast, and use 14px section headings with 12–13px supporting text. Repository actions become light text rows; version/update controls remain visible outlined secondary buttons. No global theme change, new animation or behavior is introduced. Verify Chinese/English wrapping, 744px compact and 1224px/1584px wide content viewports, readable title over art, and unchanged navigation/footer behavior.

## Status bar product facts (2026-09-29)

The trailing status group contains exactly four product facts: DSHKer version from `APP_METADATA`, DSH version from the active commit (showing its known release tag when that exact commit is tagged, otherwise branch plus short commit), DSH runtime state from the Harness lifecycle projection, and coordinator-network reach from the selected service session. Unknown, preparing, missing, and invalid DSH version states remain explicit; no API version or application-scope diagnostic is substituted into the product status line. Full DSH commit identity remains available in the hover title and accessible name.

The facts remain visible while a Launcher operation runs. Its existing progress control occupies only the flexible space between the leading Menu/Console controls and the trailing facts. Runtime failure is red, active runtime/network is green, starting is accent-colored, and stopped/unread facts stay muted. The group may ellipsize within the existing fixed-height status bar; its accessible names and title retain the complete value. This is a renderer-only presentation change with no IPC, persistence, or runtime behavior change.
