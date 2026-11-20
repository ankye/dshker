import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  fetchLauncherBranch,
  readAdvertisedLauncherBranches,
  readCachedLauncherBranchTips
} from './launcher-version-remote'

const temporaryRoots: string[] = []

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function git(repository: string, ...args: readonly string[]): string {
  return execFileSync('git', ['-C', repository, ...args], {
    encoding: 'utf8',
    windowsHide: true
  }).trim()
}

function createRepository() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'launcher-version-remote-')))
  temporaryRoots.push(root)
  const remote = path.join(root, 'remote.git')
  const upstream = path.join(root, 'upstream')
  const local = path.join(root, 'harness')
  git(root, 'init', '-q', '--bare', '--initial-branch=master', remote)
  git(root, 'init', '-q', '--initial-branch=master', upstream)
  git(upstream, 'config', 'user.name', 'Launcher Regression')
  git(upstream, 'config', 'user.email', 'launcher-regression@example.invalid')
  git(upstream, 'config', 'commit.gpgSign', 'false')
  git(upstream, 'config', 'tag.gpgSign', 'false')
  git(upstream, 'commit', '-q', '--allow-empty', '-m', 'Bundled master')
  const bundled = git(upstream, 'rev-parse', 'HEAD')
  git(upstream, 'push', '-q', remote, 'master')
  git(
    root,
    'clone',
    '-q',
    '--single-branch',
    '--branch',
    'master',
    pathToFileURL(remote).href,
    local
  )
  git(local, 'config', 'remote.origin.tagOpt', '--tags')
  git(upstream, 'commit', '-q', '--allow-empty', '-m', 'Current master')
  const master = git(upstream, 'rev-parse', 'HEAD')
  git(upstream, 'tag', '-a', 'v1.0.0', '-m', 'Stable release')
  git(upstream, 'switch', '-q', '-c', 'feature/selected', bundled)
  git(upstream, 'commit', '-q', '--allow-empty', '-m', 'Selected branch')
  const selected = git(upstream, 'rev-parse', 'HEAD')
  git(upstream, 'tag', '-a', 'feature-1.0.0', '-m', 'Feature snapshot')
  git(upstream, 'switch', '-q', '-c', 'other', bundled)
  git(upstream, 'commit', '-q', '--allow-empty', '-m', 'Unrelated branch')
  const unrelated = git(upstream, 'rev-parse', 'HEAD')
  git(upstream, 'tag', 'unrelated-1.0.0')
  git(upstream, 'push', '-q', '--tags', remote, 'master', 'feature/selected', 'other')
  return { local, bundled, master, selected, unrelated }
}

function hasCommit(repository: string, commit: string): boolean {
  return (
    spawnSync('git', ['-C', repository, 'cat-file', '-e', `${commit}^{commit}`], {
      stdio: 'ignore',
      windowsHide: true
    }).status === 0
  )
}

describe('Launcher version remote scope', () => {
  it('discovers branches without downloading commits or publishing tracking refs', async () => {
    const { local, bundled, master, selected, unrelated } = createRepository()
    await expect(readAdvertisedLauncherBranches('git', local)).resolves.toEqual(
      new Map([
        ['feature/selected', selected],
        ['master', master],
        ['other', unrelated]
      ])
    )
    await expect(readCachedLauncherBranchTips('git', local)).resolves.toEqual(
      new Map([['master', bundled]])
    )
    expect(hasCommit(local, master)).toBe(false)
    expect(hasCommit(local, selected)).toBe(false)
    expect(hasCommit(local, unrelated)).toBe(false)
  })

  it('fetches master and its reachable tag even when origin config normally fetches all tags', async () => {
    const { local, bundled, master, selected, unrelated } = createRepository()
    await fetchLauncherBranch('git', local, 'master', () => undefined)
    await expect(readCachedLauncherBranchTips('git', local)).resolves.toEqual(
      new Map([['master', master]])
    )
    expect(git(local, 'tag', '--list')).toBe('v1.0.0')
    expect(git(local, 'rev-parse', 'refs/tags/v1.0.0^{commit}')).toBe(master)
    expect(git(local, 'rev-parse', 'HEAD')).toBe(bundled)
    expect(hasCommit(local, selected)).toBe(false)
    expect(hasCommit(local, unrelated)).toBe(false)
    expect(git(local, 'config', 'remote.origin.tagOpt')).toBe('--tags')
  })

  it('fetches only the explicitly selected branch and leaves existing refs and tags alone', async () => {
    const { local, bundled, master, selected, unrelated } = createRepository()
    git(local, 'update-ref', 'refs/remotes/origin/unrelated-existing', bundled)
    git(local, 'tag', 'existing-tag')
    await fetchLauncherBranch('git', local, 'feature/selected', () => undefined)
    await expect(readCachedLauncherBranchTips('git', local)).resolves.toEqual(
      new Map([
        ['feature/selected', selected],
        ['master', bundled],
        ['unrelated-existing', bundled]
      ])
    )
    expect(git(local, 'tag', '--list')).toBe('existing-tag')
    expect(git(local, 'rev-parse', 'HEAD')).toBe(bundled)
    expect(hasCommit(local, master)).toBe(false)
    expect(hasCommit(local, unrelated)).toBe(false)
  })
})
