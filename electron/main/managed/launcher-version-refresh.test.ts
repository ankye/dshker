import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import type { CoreHarnessRuntimePort } from '../core/harness-runtime'
import { LauncherHarnessService } from './launcher-harness-service'
import { readCurrentVersionPointer } from './launcher-version-store'

const execFileAsync = promisify(execFile)
const roots: string[] = []
const integrationRef = 'refs/remotes/origin/integration'
const masterRef = 'refs/remotes/origin/master'

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function git(directory: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', directory, ...args], {
    encoding: 'utf8',
    windowsHide: true
  })
  return stdout.trim()
}

async function commit(directory: string, subject: string): Promise<string> {
  await writeFile(path.join(directory, 'source.txt'), `${subject}\n`)
  await git(directory, 'add', 'source.txt')
  await git(
    directory,
    '-c',
    'user.name=Launcher Test',
    '-c',
    'user.email=launcher-test@example.invalid',
    '-c',
    'commit.gpgSign=false',
    'commit',
    '-m',
    subject
  )
  return git(directory, 'rev-parse', 'HEAD')
}

async function createOrigin(): Promise<{
  readonly root: string
  readonly origin: string
  readonly checkout: string
  readonly base: string
  readonly master: string
  readonly integration: string
  readonly unrelated: string
}> {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'launcher-version-refresh-')))
  roots.push(root)
  const origin = path.join(root, 'origin.git')
  const source = path.join(root, 'source')
  const checkout = path.join(root, 'harness')
  await git(root, 'init', '--bare', '--initial-branch=master', origin)
  await git(root, 'init', '--initial-branch=master', source)
  const base = await commit(source, 'initial checkout')
  await git(source, 'remote', 'add', 'origin', origin)
  await git(source, 'push', 'origin', 'master')
  await git(
    root,
    'clone',
    '--no-local',
    '--single-branch',
    '--branch=master',
    '--no-tags',
    origin,
    checkout
  )

  const master = await commit(source, 'new master commit')
  await git(source, 'tag', 'v1.0.0')
  await git(source, 'switch', '--create', 'integration', base)
  const integration = await commit(source, 'integration-only commit')
  await git(source, 'tag', 'integration-build')
  await git(source, 'switch', '--create', 'unrelated', base)
  const unrelated = await commit(source, 'unrelated commit')
  await git(source, 'tag', 'unrelated-build')
  await git(source, 'push', 'origin', '--all')
  await git(source, 'push', 'origin', '--tags')
  return { root, origin, checkout, base, master, integration, unrelated }
}

const pnpmUnavailable = 'The test deliberately stops at pnpm resolution.'

function createService(root: string, checkout: string) {
  const unexpectedRuntimeCall = async (): Promise<never> => {
    throw new Error('Refreshing and switching versions must not start the runtime.')
  }
  const runtime: CoreHarnessRuntimePort = {
    start: unexpectedRuntimeCall,
    stop: unexpectedRuntimeCall,
    status: async () => undefined,
    console: unexpectedRuntimeCall,
    portGet: async () => ({ mode: 'auto' }),
    portSet: unexpectedRuntimeCall
  }
  const pointerPath = path.join(root, 'harness-current.json')
  const service = new LauncherHarnessService({
    harnessDirectory: checkout,
    versionsDirectory: path.join(root, 'versions'),
    currentVersionPointerPath: pointerPath,
    pluginSourcesDirectory: path.join(root, 'plugins'),
    dshHomeDirectory: path.join(root, 'dsh-home'),
    launchPreferencesPath: path.join(root, 'launch-preferences.json'),
    launchLogPath: path.join(root, 'dsh-web.log'),
    diagnosticsPatchPath: path.join(root, 'verbose.patch.yml'),
    gitExecutable: 'git',
    pnpmExecutable: process.execPath,
    pnpmLauncher: {
      executable: process.execPath,
      prefixArguments: [],
      commandSearchPath: path.dirname(process.execPath),
      resolutionError: pnpmUnavailable
    },
    resolveDshCommandSearchPath: unexpectedRuntimeCall,
    runtime: () => runtime
  })
  return { service, pointerPath }
}

describe('Launcher version refresh and branch fetch', () => {
  it('lists remote branches without downloading objects and fetches only the selected branch', async () => {
    const { root, checkout, base, master, integration, unrelated } = await createOrigin()
    const { service, pointerPath } = createService(root, checkout)

    const refreshed = await service.refreshVersions()

    expect(refreshed.branches).toEqual(['integration', 'master', 'unrelated'])
    expect(refreshed.stableVersions).toEqual([])
    expect(refreshed.commits.map(({ hash }) => hash)).toEqual([base])
    expect(await git(checkout, 'rev-parse', masterRef)).toBe(base)
    expect(await git(checkout, 'rev-parse', 'HEAD')).toBe(base)
    await expect(readCurrentVersionPointer(pointerPath)).resolves.toBeUndefined()
    await expect(git(checkout, 'rev-parse', '--verify', integrationRef)).rejects.toThrow()
    await expect(git(checkout, 'cat-file', '-e', master)).rejects.toThrow()
    await expect(git(checkout, 'cat-file', '-e', integration)).rejects.toThrow()
    await expect(git(checkout, 'cat-file', '-e', unrelated)).rejects.toThrow()
    expect(await git(checkout, 'tag', '--list')).toBe('')

    await expect(service.switchBranch('integration')).rejects.toMatchObject({
      code: 'runtime.spawn_failed',
      message: pnpmUnavailable
    })

    expect(await git(checkout, 'rev-parse', integrationRef)).toBe(integration)
    expect(await git(checkout, 'rev-parse', 'HEAD')).toBe(integration)
    expect(await git(checkout, 'rev-parse', masterRef)).toBe(base)
    expect(await git(checkout, 'tag', '--list')).toBe('')
    await expect(git(checkout, 'cat-file', '-e', master)).rejects.toThrow()
    await expect(git(checkout, 'cat-file', '-e', unrelated)).rejects.toThrow()
    await expect(readCurrentVersionPointer(pointerPath)).resolves.toEqual({
      status: 'preparing',
      checkout: 'repository',
      commit: integration,
      branch: 'integration'
    })
  })

  it('fetches the latest master and its reachable tag on explicit update', async () => {
    const { root, checkout, master, integration, unrelated } = await createOrigin()
    const { service, pointerPath } = createService(root, checkout)
    await service.refreshVersions()

    await expect(service.update()).rejects.toMatchObject({
      code: 'runtime.spawn_failed',
      message: pnpmUnavailable
    })

    expect(await git(checkout, 'rev-parse', masterRef)).toBe(master)
    expect(await git(checkout, 'rev-parse', 'HEAD')).toBe(master)
    expect(await git(checkout, 'tag', '--list')).toBe('v1.0.0')
    await expect(git(checkout, 'cat-file', '-e', integration)).rejects.toThrow()
    await expect(git(checkout, 'cat-file', '-e', unrelated)).rejects.toThrow()
    await expect(readCurrentVersionPointer(pointerPath)).resolves.toMatchObject({
      status: 'preparing',
      commit: master,
      branch: 'master'
    })
    await expect(service.getState()).resolves.toMatchObject({
      stableVersions: [expect.objectContaining({ tag: 'v1.0.0', hash: master })]
    })
  })

  it('switches a cached branch while origin is unavailable', async () => {
    const { root, origin, checkout, integration } = await createOrigin()
    const { service, pointerPath } = createService(root, checkout)
    await git(checkout, 'fetch', '--no-tags', 'origin', `refs/heads/integration:${integrationRef}`)
    await rename(origin, path.join(root, 'unavailable.git'))

    await expect(service.switchBranch('integration')).rejects.toMatchObject({
      code: 'runtime.spawn_failed',
      message: pnpmUnavailable
    })

    expect(await git(checkout, 'rev-parse', 'HEAD')).toBe(integration)
    await expect(readCurrentVersionPointer(pointerPath)).resolves.toMatchObject({
      status: 'preparing',
      commit: integration,
      branch: 'integration'
    })
  })

  it('refuses checkout when the selected branch moved after refresh', async () => {
    const { root, origin, checkout, base, unrelated } = await createOrigin()
    const { service, pointerPath } = createService(root, checkout)
    await service.refreshVersions()
    await git(origin, 'update-ref', 'refs/heads/integration', unrelated)

    await expect(service.switchBranch('integration')).rejects.toMatchObject({
      code: 'runtime.input_invalid'
    })

    expect(await git(checkout, 'rev-parse', integrationRef)).toBe(unrelated)
    expect(await git(checkout, 'rev-parse', 'HEAD')).toBe(base)
    await expect(readCurrentVersionPointer(pointerPath)).resolves.toBeUndefined()
  })
})
