import { appendFile, copyFile, stat } from 'node:fs/promises'
import {
  type LauncherHarnessConsoleEntry,
  type LauncherHarnessLogFileView,
  type LauncherHarnessPluginView,
  type LauncherHarnessPortSetting,
  type LauncherHarnessState
} from '../../../src/shared/contracts'
import { randomUUID } from 'node:crypto'
import type {
  CoreHarnessLaunchRequest,
  CoreHarnessLaunchView,
  CoreHarnessRuntimePort,
  CoreHarnessState
} from '../core/harness-runtime'
import { LauncherRuntimeFeed } from './launcher-runtime-feed'
import { launchFailureEventText } from './launch-failure'
import { ManagedHarnessRuntimeError } from './runtime-errors'
import {
  launcherProfilePluginArguments,
  pnpmCommandEnvironment,
  resolvePnpmCommand,
  launcherGitArguments
} from './launcher-harness-commands'
import {
  classifyChildConsoleStream,
  describePluginInstallSource,
  formatLauncherLifecycleEvent
} from './launcher-console-format'
import {
  readHarnessReadiness,
  assertLauncherGitRepository,
  readProfilePluginViews,
  tryReadLauncherCheckoutMetadata
} from './launcher-harness-views'
import {
  fetchLauncherBranch,
  isLauncherOriginBranch,
  readAdvertisedLauncherBranches,
  readCachedLauncherBranchTips
} from './launcher-version-remote'
import { LauncherOperationReporter } from './launcher-operation-reporter'
import {
  launcherVersionDirectory,
  materializeLauncherVersion,
  readCurrentVersionPointer,
  assertLauncherVersionCheckout,
  type LauncherVersionPointer
} from './launcher-version-store'
import { terminateManagedProcessTree } from './process-tree'
import { runText } from './process-utils'
import { localGitHubPluginSource } from './legacy-plugin-source'
import { ManagedPluginSources, type ManagedPluginInstallSource } from './managed-plugin-sources'
import { assertPortSetting } from './launch-preferences'
import { assertProfileCompatibility } from './profile-compatibility'

/** A plugin command may resolve locally, but must never leave the UI busy indefinitely. */
const PLUGIN_COMMAND_TIMEOUT_MILLISECONDS = 120_000
const ORIGIN_MASTER = 'refs/remotes/origin/master'

interface ActiveLauncherVersion {
  readonly pointer: LauncherVersionPointer
  readonly directory: string
}

/**
 * The one DSH Web subject this service owns.
 *
 * The core keys a launch by subject, and the Launcher has exactly one native web
 * profile, so a second launch is refused by the core as an operation in
 * progress rather than by a shell-side flag.
 */
export const LAUNCHER_HARNESS_SUBJECT = 'launcher-harness'

export {
  githubTreePluginUrl,
  parseManagedGitSource,
  type ManagedPluginInstallSource
} from './managed-plugin-sources'
export { parseAnnouncedWebUrl } from './announced-web-url'
export { assertPortSetting } from './launch-preferences'
export {
  gitUrlOf,
  localPathOf,
  normalizeGitRemote,
  parseProfilePluginRecords
} from './profile-plugins'
export {
  classifyChildConsoleStream,
  describePluginInstallSource,
  formatLauncherLifecycleEvent,
  formatLauncherOperationFailure,
  formatLauncherStepCompletion,
  formatLauncherStepHeartbeat
} from './launcher-console-format'

/** Inputs for the single Launcher-owned Harness checkout. */
export interface LauncherHarnessServiceOptions {
  /** Main Git repository and checkout for new installations. */
  readonly harnessDirectory: string
  /** Contains the active checkout for installations upgraded from per-version worktrees. */
  readonly versionsDirectory: string
  /** Atomic record of the checkout anchor and its preparation state. */
  readonly currentVersionPointerPath: string
  /** Launcher-owned root for cloned and copied plugin sources. */
  readonly pluginSourcesDirectory: string
  readonly dshHomeDirectory: string
  /** Launcher-owned preferences outside the checkout, retained across revision switches. */
  readonly launchPreferencesPath: string
  /** Durable DSH Web log outside the checkout. */
  readonly launchLogPath: string
  /** Launcher-owned DSH overlay enabling detailed Cordis startup diagnostics for this child only. */
  readonly diagnosticsPatchPath: string
  readonly gitExecutable: string
  readonly pnpmExecutable: string
  /** Direct pnpm command for platforms whose registered pnpm is a shell shim. */
  readonly pnpmLauncher: Readonly<{
    /** Set when the packaged pnpm could not be resolved; the launch is refused with it. */
    readonly resolutionError?: string
    readonly executable: string
    readonly prefixArguments: readonly string[]
    /** PATH required by pnpm's shell entrypoint and its subprocesses. */
    readonly commandSearchPath: string
  }>
  /** Resolves the child-only PATH lazily when a DSH Web launch is requested. */
  readonly resolveDshCommandSearchPath: () => Promise<string>
  /** Authoritative owner of the DSH Web child. */
  readonly runtime?: () => CoreHarnessRuntimePort | undefined
}

/** Starts the packaged checkout without changing its native DSH configuration. */
export class LauncherHarnessService {
  readonly #options: LauncherHarnessServiceOptions
  readonly #pluginSources: ManagedPluginSources
  /** Operation start/step/failure records on the console feed and durable log. */
  readonly #operations: LauncherOperationReporter
  #launchState: LauncherHarnessState['launch'] = { kind: 'stopped' }
  readonly #launchListeners = new Set<(state: LauncherHarnessState['launch']) => void>()
  get #launch(): LauncherHarnessState['launch'] {
    return this.#launchState
  }
  set #launch(state: LauncherHarnessState['launch']) {
    this.#launchState = Object.freeze({ ...state })
    for (const listener of this.#launchListeners) listener(this.#launchState)
  }
  /** Main-owned lifecycle feed; no renderer authority or guessed runtime endpoint. */
  getRuntimeState(): LauncherHarnessState['launch'] {
    return this.#launchState
  }
  onRuntimeState(listener: (state: LauncherHarnessState['launch']) => void): () => void {
    this.#launchListeners.add(listener)
    return () => {
      this.#launchListeners.delete(listener)
    }
  }
  /** Follows the core's launch record and console feed while one is live. */
  readonly #feed = new LauncherRuntimeFeed({
    runtime: () => this.#runtime(),
    subjectId: LAUNCHER_HARNESS_SUBJECT,
    onConsole: (stream, text) => this.#appendConsoleEntry(stream, text),
    onLaunch: (view) => this.#applyLaunchView(view)
  })
  /** Bounded activity feed: Launcher operations, their child output, and the DSH Web launch. */
  #console: LauncherHarnessConsoleEntry[] = []
  /** Monotonic console sequence; append events and snapshots are unioned by it. */
  #consoleSeq = 0
  /** Timestamp of the newest console entry; heartbeat steps read it to stay quiet. */
  #lastConsoleAppendAt = 0
  /** Listeners notified once per appended entry; Electron IPC wiring is the only subscriber. */
  readonly #consoleListeners = new Set<(entry: LauncherHarnessConsoleEntry) => void>()
  #port: LauncherHarnessPortSetting = { mode: 'auto' }
  #portLoaded = false
  #bootstrap: 'preparing' | { readonly kind: 'failed'; readonly message: string } | undefined
  #advertisedBranches: ReadonlyMap<string, string> | undefined

  constructor(options: LauncherHarnessServiceOptions) {
    this.#options = options
    this.#pluginSources = new ManagedPluginSources({
      pluginsDirectory: options.pluginSourcesDirectory,
      gitExecutable: options.gitExecutable
    })
    this.#operations = new LauncherOperationReporter({
      launchLogPath: options.launchLogPath,
      isOperationAdmissionBlocked: () => this.#bootstrap === 'preparing',
      emit: (message) =>
        this.#appendConsoleEntry('launcher', formatLauncherLifecycleEvent(message)),
      lastConsoleAppendAt: () => this.#lastConsoleAppendAt
    })
  }
  /** True while Git, dependency installation, build, or plugin reconciliation is running. */
  hasActiveOperation(): boolean {
    return this.#bootstrap === 'preparing' || this.#operations.isActive()
  }
  /** Records package initialization progress without changing the Harness checkout. */
  setBootstrapState(
    state: 'preparing' | { readonly kind: 'failed'; readonly message: string } | undefined
  ): void {
    this.#bootstrap = state
    // Bootstrap runs before any checkout exists, so these events are often the
    // only thing the Console can show while the first DSH install is working.
    if (state === 'preparing') {
      this.#appendLauncherEvent('Preparing the bundled DSH (first-run package installation).')
      return
    }
    if (state === undefined) {
      this.#appendLauncherEvent('Bundled DSH preparation completed.')
      return
    }
    this.#appendLauncherEvent(`Bundled DSH preparation failed: ${state.message}`)
  }
  /** Records one step performed outside this service, such as bundled-seed preparation. */
  recordOperationActivity(message: string): void {
    this.#appendLauncherEvent(message)
  }
  /**
   * Subscribes to every console entry appended after subscription.
   *
   * Returns the unsubscribe function. The service stays Electron-free; the IPC
   * layer forwards these entries as the main-to-renderer push channel.
   */
  onConsoleAppend(listener: (entry: LauncherHarnessConsoleEntry) => void): () => void {
    this.#consoleListeners.add(listener)
    return () => {
      this.#consoleListeners.delete(listener)
    }
  }
  /** Returns only facts read from the Launcher checkout and the native DSH web profile. */
  async getState(): Promise<LauncherHarnessState> {
    await this.#loadPort()
    if (this.#bootstrap === 'preparing') {
      return {
        ...(await this.#stateTail()),
        kind: 'preparing',
        message: 'The bundled DSH is being prepared.'
      }
    }
    const active = await this.#activeVersion()
    if (active === undefined) {
      if (this.#bootstrap?.kind === 'failed') {
        return { ...(await this.#stateTail()), kind: 'invalid', message: this.#bootstrap.message }
      }
      // No active version yet: distinguish a repository that was never created
      // (fresh install before the seed) from one awaiting its first version.
      let repositoryExists = false
      try {
        await assertLauncherGitRepository(this.#options.harnessDirectory)
        repositoryExists = true
      } catch {
        repositoryExists = false
      }
      const base = {
        ...(await this.#stateTail()),
        kind: (repositoryExists ? 'invalid' : 'missing') as 'invalid' | 'missing'
      }
      return repositoryExists
        ? {
            ...base,
            message: 'The active DSH version has not been prepared yet.'
          }
        : {
            ...base,
            message: 'The Launcher Harness directory has not been initialized.'
          }
    }
    try {
      await this.#assertVersionReady(active)
    } catch (error) {
      if (!(error instanceof ManagedHarnessRuntimeError)) throw error
      return {
        ...(await this.#stateTail()),
        kind: 'invalid',
        harnessDirectory: active.directory,
        currentBranch: active.pointer.status === 'legacy' ? null : active.pointer.branch,
        revision: active.pointer.commit,
        message: error.message
      }
    }
    const [metadata, plugins] = await Promise.all([
      tryReadLauncherCheckoutMetadata(this.#options.gitExecutable, this.#options.harnessDirectory),
      readProfilePluginViews(
        this.#options.gitExecutable,
        this.#options.dshHomeDirectory,
        this.#pluginSources
      )
    ])
    return {
      kind: 'ready',
      harnessDirectory: active.directory,
      remoteUrl: metadata.remoteUrl ?? '',
      currentBranch: active.pointer.status === 'legacy' ? null : active.pointer.branch,
      branches: this.#branchNames(metadata.branches),
      revision: active.pointer.commit,
      launch: this.#launch,
      port: this.#port,
      commits: metadata.commits,
      stableVersions: metadata.stableVersions,
      plugins,
      console: this.#console,
      logFile: await this.#logFileView()
    }
  }
  /** Shared tail for every non-ready state: recovery metadata keeps the version list usable. */
  async #stateTail() {
    const metadata = await tryReadLauncherCheckoutMetadata(
      this.#options.gitExecutable,
      this.#options.harnessDirectory
    )
    return {
      harnessDirectory: this.#options.harnessDirectory,
      launch: this.#launch,
      port: this.#port,
      remoteUrl: metadata.remoteUrl,
      branches: this.#branchNames(metadata.branches),
      revision: metadata.revision,
      commits: metadata.commits,
      stableVersions: metadata.stableVersions,
      plugins: [] as const,
      console: this.#console,
      logFile: await this.#logFileView()
    }
  }
  /** Reports the log path whether or not a launch has created the file yet. */
  async #logFileView(): Promise<LauncherHarnessLogFileView> {
    try {
      const metadata = await stat(this.#options.launchLogPath)
      return { path: this.#options.launchLogPath, exists: true, byteLength: metadata.size }
    } catch {
      // Absent before the first launch: the path is still the answer the user needs.
      return { path: this.#options.launchLogPath, exists: false, byteLength: 0 }
    }
  }
  /**
   * Reveals the log in the OS file manager.
   *
   * The path is service-owned rather than renderer-supplied, so the renderer
   * cannot ask the main process to reveal an arbitrary location.
   */
  async revealLog(showItemInFolder: (target: string) => void): Promise<LauncherHarnessLogFileView> {
    const view = await this.#logFileView()
    if (!view.exists) {
      throw new ManagedHarnessRuntimeError(
        'runtime.not_found',
        'No launch log exists yet; start DSH Web first.'
      )
    }
    showItemInFolder(view.path)
    return view
  }
  /** Copies the log to a caller-chosen destination; the service never picks the path. */
  async exportLog(destination: string): Promise<LauncherHarnessLogFileView> {
    const view = await this.#logFileView()
    if (!view.exists) {
      throw new ManagedHarnessRuntimeError(
        'runtime.not_found',
        'No launch log exists yet; start DSH Web first.'
      )
    }
    await copyFile(view.path, destination)
    return view
  }
  /** Refreshes advertised branch tips without downloading Git objects. */
  async refreshVersions(): Promise<LauncherHarnessState> {
    return this.#operations.reportOperation('Refreshing the DSH version list', async () => {
      await this.#assertSwitchableRepository()
      const { gitExecutable, harnessDirectory } = this.#options
      this.#advertisedBranches = await this.#operations.loggedStep(
        'Reading available DSH branches from origin',
        () => readAdvertisedLauncherBranches(gitExecutable, harnessDirectory)
      )
      return this.getState()
    })
  }
  /** Switches the active version to the newest fetched master commit. */
  async update(): Promise<LauncherHarnessState> {
    return this.#operations.reportOperation(
      'Updating DSH to the newest origin/master commit',
      async () => {
        await this.#assertSwitchableRepository()
        const commit = await this.#fetchBranch('master')
        if (this.#advertisedBranches !== undefined) {
          this.#advertisedBranches = new Map(this.#advertisedBranches).set('master', commit)
        }
        await this.#materializeVersion(commit, 'master', ORIGIN_MASTER)
        return this.getState()
      }
    )
  }
  /** Prepares HEAD in the bundled clone on the first run. Existing installs wait for an explicit switch. */
  async prepareCurrentVersion(): Promise<LauncherHarnessState> {
    return this.#operations.reportOperation(
      'Preparing the active DSH version from the existing repository',
      async () => {
        await this.#assertSwitchableRepository()
        if (
          (await readCurrentVersionPointer(this.#options.currentVersionPointerPath)) !== undefined
        ) {
          return this.getState()
        }
        await this.#materializeVersion(await this.#resolveRevision('HEAD'), null, ORIGIN_MASTER)
        return this.getState()
      },
      { allowWhileAdmissionBlocked: true }
    )
  }
  /** Copies or clones a source under Launcher control, then installs that copy through DSH. */
  async installPlugin(source: ManagedPluginInstallSource): Promise<LauncherHarnessState> {
    return this.#operations.reportOperation(
      `Installing ${describePluginInstallSource(source)}`,
      async () => {
        await this.#assertReadyForVersionOperation()
        const before = await this.#pluginViews()
        const materialized = await this.#pluginSources.materialize(source)
        let pluginCommandSucceeded = false
        try {
          await this.#runPluginCommand(
            launcherProfilePluginArguments('add', `file:${materialized.installDirectory}`)
          )
          pluginCommandSucceeded = true
          const after = await this.#pluginViews()
          const installed = after.filter(
            (plugin) =>
              plugin.origin === 'user' && !before.some((previous) => previous.name === plugin.name)
          )
          if (installed.length !== 1) {
            throw new ManagedHarnessRuntimeError(
              'runtime.plugin_operation_failed',
              'DSH did not report exactly one newly installed plugin.'
            )
          }
          await this.#pluginSources.record(installed[0].name, materialized)
          return this.getState()
        } catch (error) {
          // Once DSH accepted the source, its native profile can reference it. Do
          // not remove the directory if a later profile inspection or source-map
          // write fails, or that profile would be left pointing at a missing path.
          if (!pluginCommandSucceeded) {
            await this.#pluginSources.discard(materialized.managedDirectory)
          }
          throw error
        }
      }
    )
  }
  /** Extracts one native-selected plugin ZIP into Launcher ownership, then installs it through DSH. */
  async installPluginArchive(archivePath: string): Promise<LauncherHarnessState> {
    return this.installPlugin({ kind: 'archive', path: archivePath })
  }
  /** Fetches managed Git sources to calculate update availability without changing DSH's profile. */
  async refreshPlugins(): Promise<LauncherHarnessState> {
    return this.#operations.reportOperation(
      'Checking managed plugin sources for updates',
      async () => {
        await this.#pluginSources.refreshGitSourceStatus()
        return this.getState()
      }
    )
  }
  /** Removes exactly one user-installed plugin from the native web profile via the DSH CLI. */
  async uninstallPlugin(name: string): Promise<LauncherHarnessState> {
    return this.#operations.reportOperation(`Removing plugin ${name}`, async () => {
      if (!/^(?:@[^/@\s]+\/)?[^/@\s]+$/u.test(name) || name.length === 0) {
        throw new ManagedHarnessRuntimeError(
          'runtime.input_invalid',
          'A valid plugin package name is required.'
        )
      }
      await this.#assertReadyForVersionOperation()
      const plugins = await this.#pluginViews()
      const target = plugins.find((plugin) => plugin.name === name)
      if (target === undefined || target.origin !== 'user') {
        throw new ManagedHarnessRuntimeError(
          'runtime.input_invalid',
          'Only a user-installed plugin can be removed.'
        )
      }
      await this.#runPluginCommand(launcherProfilePluginArguments('remove', name))
      await this.#pluginSources.remove(name)
      return this.getState()
    })
  }
  /** Updates exactly one Git-managed plugin source, then lets DSH reconcile that package. */
  async updatePlugin(name: string): Promise<LauncherHarnessState> {
    return this.#operations.reportOperation(`Updating plugin ${name}`, async () => {
      if (!/^(?:@[^/@\s]+\/)?[^/@\s]+$/u.test(name) || name.length === 0) {
        throw new ManagedHarnessRuntimeError(
          'runtime.input_invalid',
          'A valid plugin package name is required.'
        )
      }
      await this.#assertReadyForVersionOperation()
      const plugins = await this.#pluginViews()
      const target = plugins.find((plugin) => plugin.name === name)
      if (target === undefined || target.origin !== 'user') {
        throw new ManagedHarnessRuntimeError(
          'runtime.input_invalid',
          'Only a user-installed plugin can be updated.'
        )
      }
      await this.#pluginSources.update(name)
      await this.#runPluginCommand(launcherProfilePluginArguments('update', name))
      return this.getState()
    })
  }
  /**
   * Moves one legacy local Git plugin into a Launcher-owned clone, then asks
   * DSH to use that clone as its installed source. The native profile remains
   * the only installation authority.
   */
  async adoptPlugin(name: string): Promise<LauncherHarnessState> {
    return this.#operations.reportOperation(
      `Moving plugin ${name} under DSHKer management`,
      async () => {
        this.#assertPluginName(name)
        await this.#assertReadyForVersionOperation()
        const plugins = await this.#pluginViews()
        const target = plugins.find((plugin) => plugin.name === name)
        if (target === undefined || target.origin !== 'user') {
          throw new ManagedHarnessRuntimeError(
            'runtime.input_invalid',
            'Only a user-installed plugin can be moved under DSHKer management.'
          )
        }
        if (target.managedGitSource !== undefined) {
          throw new ManagedHarnessRuntimeError(
            'runtime.input_invalid',
            'This plugin is already managed by DSHKer. Use update instead.'
          )
        }

        const materialized = await this.#pluginSources.materialize({
          kind: 'git',
          url: await localGitHubPluginSource(this.#options.gitExecutable, target)
        })
        let pluginCommandSucceeded = false
        try {
          await this.#runPluginCommand(
            launcherProfilePluginArguments('add', `file:${materialized.installDirectory}`)
          )
          pluginCommandSucceeded = true
          const after = await this.#pluginViews()
          const installed = after.find((plugin) => plugin.name === name && plugin.origin === 'user')
          if (installed === undefined) {
            throw new ManagedHarnessRuntimeError(
              'runtime.plugin_operation_failed',
              'DSH did not retain the moved plugin in its native profile.'
            )
          }
          await this.#pluginSources.record(name, materialized)
          return this.getState()
        } catch (error) {
          if (!pluginCommandSucceeded) {
            await this.#pluginSources.discard(materialized.managedDirectory)
          }
          throw error
        }
      }
    )
  }
  /**
   * Runs one DSH plugin CLI command, reporting a CLI refusal as a plugin
   * failure rather than a launch failure.
   */
  async #runPluginCommand(arguments_: readonly string[], workingDirectory?: string): Promise<void> {
    try {
      await this.#runPnpm(arguments_, {
        workingDirectory,
        detached: process.platform !== 'win32',
        timeoutMilliseconds: PLUGIN_COMMAND_TIMEOUT_MILLISECONDS,
        onTimeout: (processId: number | undefined) =>
          terminateManagedProcessTree(processId, process.platform)
      })
    } catch (error) {
      throw new ManagedHarnessRuntimeError(
        'runtime.plugin_operation_failed',
        error instanceof Error ? error.message : 'The DSH plugin command failed.'
      )
    }
  }
  /** Rejects an invalid package identifier before it becomes a DSH CLI argument. */
  #assertPluginName(name: string): void {
    if (/^(?:@[^/@\s]+\/)?[^/@\s]+$/u.test(name) && name.length > 0) return
    throw new ManagedHarnessRuntimeError(
      'runtime.input_invalid',
      'A valid plugin package name is required.'
    )
  }
  /** Materializes an explicitly selected commit from origin/master. */
  async switchVersion(commit: string): Promise<LauncherHarnessState> {
    return this.#operations.reportOperation(`Switching DSH to commit ${commit}`, async () => {
      if (!/^[0-9a-f]{40}$/u.test(commit)) {
        throw new ManagedHarnessRuntimeError(
          'runtime.input_invalid',
          'A complete DSH commit SHA is required.'
        )
      }
      await this.#assertSwitchableRepository()
      await this.#materializeVersion(commit, null, ORIGIN_MASTER)
      return this.getState()
    })
  }
  /** Builds the selected commit in the existing checkout. */
  async #materializeVersion(
    commit: string,
    branch: string | null,
    reference: string
  ): Promise<void> {
    await materializeLauncherVersion(
      this.#options.gitExecutable,
      this.#options.harnessDirectory,
      this.#options.versionsDirectory,
      this.#options.currentVersionPointerPath,
      { commit, branch, reference },
      {
        loggedStep: (description, step) => this.#operations.loggedStep(description, step),
        install: (directory) =>
          this.#runPnpm(['install', '--frozen-lockfile'], { workingDirectory: directory }),
        build: (directory) => this.#runPnpm(['run', 'build'], { workingDirectory: directory }),
        reconcilePlugins: (directory) =>
          this.#runPluginCommand(launcherProfilePluginArguments('update'), directory),
        validate: (directory) =>
          assertProfileCompatibility(directory, this.#options.dshHomeDirectory),
        event: (message) => this.#operations.event(message)
      }
    )
  }
  async #resolveRevision(reference: string): Promise<string> {
    return (
      await runText(
        this.#options.gitExecutable,
        launcherGitArguments([
          '-C',
          this.#options.harnessDirectory,
          'rev-parse',
          '--verify',
          `${reference}^{commit}`
        ])
      )
    ).trim()
  }
  #branchNames(cached: readonly string[]): readonly string[] {
    if (this.#advertisedBranches === undefined) return cached
    return Array.from(this.#advertisedBranches.keys()).sort((left, right) =>
      left.localeCompare(right)
    )
  }
  /** Fetches one origin branch and streams its Git progress into the console. */
  async #fetchBranch(branch: string): Promise<string> {
    const { gitExecutable, harnessDirectory } = this.#options
    return this.#operations.loggedStep(`Fetching DSH branch ${branch} from origin`, async () => {
      await fetchLauncherBranch(gitExecutable, harnessDirectory, branch, (stream, text) =>
        this.#appendProcessOutput(stream, text)
      )
      return this.#resolveRevision(`refs/remotes/origin/${branch}`)
    })
  }
  /** Runs one pnpm command inside one version directory (the active one by default). */
  async #runPnpm(
    arguments_: readonly string[],
    execution: Readonly<{
      readonly workingDirectory?: string
      readonly detached?: boolean
      readonly timeoutMilliseconds?: number
      readonly onTimeout?: (processId: number | undefined) => void
    }> = {}
  ): Promise<void> {
    const { workingDirectory, ...childExecution } = execution
    const directory = workingDirectory ?? (await this.#requireActiveVersion()).directory
    const launch = resolvePnpmCommand(
      this.#options.pnpmExecutable,
      this.#options.pnpmLauncher,
      arguments_
    )
    await runText(launch.executable, launch.arguments, {
      cwd: directory,
      env: pnpmCommandEnvironment(this.#options.pnpmLauncher),
      onOutput: (stream, text) => this.#appendProcessOutput(stream, text),
      ...childExecution
    })
  }
  /** Switches to the exact listed tip, fetching only that branch when needed. */
  async switchBranch(branch: string): Promise<LauncherHarnessState> {
    return this.#operations.reportOperation(`Switching DSH to branch ${branch}`, async () => {
      if (!isLauncherOriginBranch(branch)) {
        throw new ManagedHarnessRuntimeError(
          'runtime.input_invalid',
          'A valid DSH branch is required.'
        )
      }
      await this.#assertSwitchableRepository()
      const { gitExecutable, harnessDirectory } = this.#options
      const cached = await readCachedLauncherBranchTips(gitExecutable, harnessDirectory)
      const selected = (this.#advertisedBranches ?? cached).get(branch)
      if (selected === undefined) {
        throw new ManagedHarnessRuntimeError(
          'runtime.input_invalid',
          'The selected DSH branch is unavailable.'
        )
      }
      if (cached.get(branch) !== selected && (await this.#fetchBranch(branch)) !== selected) {
        throw new ManagedHarnessRuntimeError(
          'runtime.input_invalid',
          'The selected DSH branch changed. Refresh the version list before switching.'
        )
      }
      const reference = `refs/remotes/origin/${branch}`
      await this.#materializeVersion(selected, branch, reference)
      return this.getState()
    })
  }
  /** Verifies the active checkout and starts DSH Web through the core. */
  async start(): Promise<LauncherHarnessState> {
    if (this.hasActiveOperation()) {
      throw new ManagedHarnessRuntimeError(
        'runtime.operation_in_progress',
        'Another DSH operation is already in progress.'
      )
    }
    // The slot is claimed before the first await: readiness checks are async, so
    // two quick activations would both pass a check placed after them and ask the
    // core for two children.
    if (this.#launch.kind === 'running' || this.#launch.kind === 'starting') {
      throw new ManagedHarnessRuntimeError(
        'runtime.operation_in_progress',
        'DSH Web is already running.'
      )
    }
    this.#launch = { kind: 'starting' }
    // The console is deliberately not cleared here: the install, update, or
    // switch that prepared this launch is the context a failed launch needs, and
    // a running DSH Web is never a reason to erase what came before it.
    this.#appendLauncherEvent('--- New DSH Web launch ---')
    this.#appendLauncherEvent('Checking the selected Harness checkout and launch settings.')
    let request: CoreHarnessLaunchRequest
    try {
      await this.#loadPort()
      const active = await this.#requireActiveVersion()
      await this.#assertVersionReady(active)
      await assertProfileCompatibility(active.directory, this.#options.dshHomeDirectory)
      const commandSearchPath = await this.#options.resolveDshCommandSearchPath()
      request = {
        launchId: randomUUID(),
        subjectId: LAUNCHER_HARNESS_SUBJECT,
        directory: active.directory,
        profile: 'pnpm',
        nodeExecutable: '',
        pnpmExecutable: this.#options.pnpmExecutable,
        pnpmPrefixArguments: this.#options.pnpmLauncher.prefixArguments,
        pnpmResolutionError: this.#options.pnpmLauncher.resolutionError ?? '',
        pnpmCommandSearchPath: commandSearchPath,
        diagnosticsPatchPath: this.#options.diagnosticsPatchPath,
        port: this.#port,
        logPath: this.#options.launchLogPath
      }
    } catch (error) {
      // A failed precondition must release the slot it just claimed.
      this.#appendLauncherEvent(
        'Launch preflight failed: ' + (error instanceof Error ? error.message : 'unknown error')
      )
      this.#launch = { kind: 'stopped' }
      throw error
    }
    let view: CoreHarnessLaunchView
    try {
      view = await (await this.#runtime()).start(request)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error'
      this.#appendLauncherEvent(
        'DSH Web process could not be created: ' + launchFailureEventText(message)
      )
      this.#launch = {
        kind: 'failed',
        message: error instanceof Error ? error.message : 'DSH Web could not start.'
      }
      throw error
    }
    this.#appendLauncherEvent(
      'Started the managed DSH Web child' +
        (view.pid === undefined ? '' : ' (pid=' + String(view.pid) + ')') +
        '; waiting for its URL announcement.'
    )
    this.#applyLaunchView(view)
    this.#feed.start()
    return this.getState()
  }
  /** The core owns the child, so a shell without one has no runtime at all. */
  async #runtime(): Promise<CoreHarnessRuntimePort> {
    const runtime = this.#options.runtime?.()
    if (runtime === undefined) {
      throw new ManagedHarnessRuntimeError(
        'runtime.child_unavailable',
        'The headless core is required to run DSH Web.'
      )
    }
    return runtime
  }
  /** Renders one core launch record as the renderer's launch view. */
  #applyLaunchView(view: CoreHarnessLaunchView): void {
    const state: CoreHarnessState = view.state
    if (state === 'starting') {
      this.#launch = { kind: 'starting' }
      return
    }
    if (state === 'running') {
      if (view.url === undefined) {
        this.#launch = { kind: 'starting' }
        return
      }
      const announced = this.#launch.kind !== 'running' || this.#launch.url !== view.url
      this.#launch = { kind: 'running', url: view.url }
      if (announced) {
        this.#appendLauncherEvent('DSH Web announced its loopback URL; runtime is ready.')
      }
      return
    }
    if (state === 'failed') {
      this.#launch = {
        kind: 'failed',
        message: view.failure?.message ?? 'DSH Web exited unexpectedly.'
      }
      return
    }
    this.#launch = { kind: 'stopped' }
  }
  /**
   * Records the port the next launch will request.
   *
   * A running child keeps its current port: the setting takes effect on the next
   * start, because DSH binds its port at startup. The core owns the document, so
   * a shell without one refuses rather than writing a second copy.
   */
  async setPort(port: LauncherHarnessPortSetting): Promise<LauncherHarnessState> {
    await this.#loadPort()
    this.#port = assertPortSetting(port)
    const runtime = await this.#runtime()
    this.#port = await runtime.portSet(this.#options.launchPreferencesPath, this.#port)
    return this.getState()
  }
  /**
   * Reads the persisted port, with the core as its only reader.
   *
   * A state read must render without a core — the log path, the console and the
   * launch record are all the shell's own — so an unreachable core leaves the
   * automatic default in place and the next launch retries and refuses properly
   * instead of pretending the setting is gone.
   */
  async #loadPort(): Promise<void> {
    if (this.#portLoaded) return
    try {
      const runtime = await this.#runtime()
      this.#port = await runtime.portGet(this.#options.launchPreferencesPath)
      this.#portLoaded = true
    } catch {
      // Reported by the operation that needs the core, not by a state read.
    }
  }
  /** Records one lifecycle event generated by the Launcher rather than the child process. */
  #appendLauncherEvent(message: string): void {
    // The core owns the launch log now, so a Launcher event is a console record:
    // writing the file from two processes would interleave two orderings.
    this.#appendConsoleEntry('launcher', formatLauncherLifecycleEvent(message))
  }
  /**
   * Mirrors one operation child's output fragment into the log and live console.
   *
   * Plugin operations still run in the shell, and their output is what the log
   * keeps for a failed step, so this one path still appends to the file. A launch
   * truncates it, exactly as the shell's own launch always did.
   */
  #appendProcessOutput(stream: 'stdout' | 'stderr', text: string): void {
    if (text.length === 0) return
    void appendFile(this.#options.launchLogPath, text, 'utf8').catch(() => undefined)
    // The same classification as the launch child: pnpm's `$ command` echoes
    // stay recognizable as commands even though pnpm writes them to stderr.
    this.#appendConsoleEntry(classifyChildConsoleStream(stream, text), text)
  }
  /** Keeps the in-memory diagnostics bounded independently of the on-disk log. */
  #appendConsoleEntry(stream: LauncherHarnessConsoleEntry['stream'], text: string): void {
    const entry: LauncherHarnessConsoleEntry = {
      stream,
      occurredAt: Date.now(),
      text,
      seq: ++this.#consoleSeq
    }
    this.#lastConsoleAppendAt = entry.occurredAt
    this.#console.push(entry)
    if (this.#console.length > 1_000) this.#console.splice(0, this.#console.length - 1_000)
    for (const listener of this.#consoleListeners) listener(entry)
  }
  /** Stops the exact DSH process tree the core created for this service. */
  async stop(): Promise<LauncherHarnessState> {
    if (this.#launch.kind !== 'running' && this.#launch.kind !== 'starting') {
      throw new ManagedHarnessRuntimeError('runtime.not_found', 'DSH Web is not running.')
    }
    this.#appendLauncherEvent('Stopping the managed DSH Web process tree.')
    const view = await (await this.#runtime()).stop(LAUNCHER_HARNESS_SUBJECT)
    this.#applyLaunchView(view)
    this.#feed.stop()
    return this.getState()
  }
  /** Stops the active DSH tree before Electron relinquishes main-process ownership. */
  async shutdown(): Promise<void> {
    if (this.#launch.kind !== 'running' && this.#launch.kind !== 'starting') return
    this.#feed.stop()
    this.#appendLauncherEvent('Launcher is shutting down the managed DSH Web process tree.')
    try {
      const view = await (await this.#runtime()).stop(LAUNCHER_HARNESS_SUBJECT)
      this.#applyLaunchView(view)
    } catch {
      // Shutdown must not fail on a core that is already gone.
    }
  }
  /** Resolves the recorded checkout anchor independently of the selected commit. */
  async #activeVersion(): Promise<ActiveLauncherVersion | undefined> {
    const pointer = await readCurrentVersionPointer(this.#options.currentVersionPointerPath)
    if (pointer === undefined) return undefined
    return {
      pointer,
      directory: launcherVersionDirectory(
        this.#options.harnessDirectory,
        this.#options.versionsDirectory,
        pointer
      )
    }
  }
  /** The active version's directory; a missing pointer is a typed failure. */
  async #requireActiveVersion(): Promise<ActiveLauncherVersion> {
    const active = await this.#activeVersion()
    if (active === undefined) {
      throw new ManagedHarnessRuntimeError(
        'runtime.worktree_invalid',
        'The active DSH version has not been prepared yet.'
      )
    }
    return active
  }

  /** Version operations require the repository and a stopped DSH Web child. */
  async #assertSwitchableRepository(): Promise<void> {
    await this.#assertDshStopped()
    try {
      await assertLauncherGitRepository(this.#options.harnessDirectory)
    } catch (error) {
      throw new ManagedHarnessRuntimeError(
        'runtime.worktree_invalid',
        error instanceof Error ? error.message : 'The Launcher Harness directory is unavailable.'
      )
    }
  }
  async #assertDshStopped(): Promise<void> {
    if (this.#launch.kind !== 'running' && this.#launch.kind !== 'starting') {
      // A headless core can retain this subject after a desktop restart.
      const view = await (await this.#runtime()).status(LAUNCHER_HARNESS_SUBJECT)
      if (view?.state === 'running' || view?.state === 'starting') {
        this.#applyLaunchView(view)
        this.#feed.start()
      }
    }
    if (this.#launch.kind === 'running' || this.#launch.kind === 'starting') {
      throw new ManagedHarnessRuntimeError(
        'runtime.busy_running',
        'Stop DSH Web before changing its version or plugins.'
      )
    }
  }
  /** Plugin operations run the DSH CLI, which needs the built active version. */
  async #assertReadyForVersionOperation(): Promise<void> {
    await this.#assertSwitchableRepository()
    await this.#assertVersionReady(await this.#requireActiveVersion())
  }
  async #assertVersionReady(active: ActiveLauncherVersion): Promise<void> {
    if (active.pointer.status === 'preparing') {
      throw new ManagedHarnessRuntimeError(
        'runtime.worktree_invalid',
        'The selected DSH version did not finish preparing. Select it again to retry.'
      )
    }
    await assertLauncherVersionCheckout(
      this.#options.gitExecutable,
      this.#options.harnessDirectory,
      active.directory,
      active.pointer.commit
    )
    const readiness = await readHarnessReadiness(active.directory)
    if (readiness.kind !== 'ready') {
      throw new ManagedHarnessRuntimeError('runtime.worktree_invalid', readiness.message)
    }
  }
  /** Reads the native profile's plugin views joined with Launcher-managed sources. */
  #pluginViews(): Promise<readonly LauncherHarnessPluginView[]> {
    return readProfilePluginViews(
      this.#options.gitExecutable,
      this.#options.dshHomeDirectory,
      this.#pluginSources
    )
  }
}
