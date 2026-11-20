import nodePath from 'node:path'
import { GitRuntimeError, selectGitBranch } from './git'
import { launcherGitArguments } from './launcher-harness-commands'
import { runText, type RunTextOptions } from './process-utils'

const REMOTE_HEAD_PREFIX = 'refs/heads/'
const ORIGIN_TRACKING_PREFIX = 'refs/remotes/origin/'

/** Branch names supported by the Launcher version picker and checkout store. */
export function isLauncherOriginBranch(value: string): boolean {
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/u.test(value) ||
    value === 'HEAD' ||
    value.startsWith('HEAD/')
  ) {
    return false
  }
  try {
    selectGitBranch(value)
    return true
  } catch {
    return false
  }
}

/** Reads advertised branch tips without downloading any of their Git objects. */
export async function readAdvertisedLauncherBranches(
  gitExecutable: string,
  repository: string
): Promise<ReadonlyMap<string, string>> {
  const output = await runText(
    gitExecutable,
    launcherGitArguments(['-C', repository, 'ls-remote', '--heads', '--refs', 'origin'])
  )
  return parseBranchTips(output, REMOTE_HEAD_PREFIX, false)
}

/** Local tracking refs are the branch observations already available when the Launcher starts. */
export async function readCachedLauncherBranchTips(
  gitExecutable: string,
  repository: string
): Promise<ReadonlyMap<string, string>> {
  const output = await runText(
    gitExecutable,
    launcherGitArguments([
      '-C',
      repository,
      'for-each-ref',
      '--format=%(objectname)%09%(refname)%09%(symref)',
      ORIGIN_TRACKING_PREFIX
    ])
  )
  return parseBranchTips(output, ORIGIN_TRACKING_PREFIX, true)
}

/** Fetches one explicit branch and keeps Git's automatic tag following for master. */
export async function fetchLauncherBranch(
  gitExecutable: string,
  repository: string,
  branch: string,
  onOutput: NonNullable<RunTextOptions['onOutput']>
): Promise<void> {
  if (!isLauncherOriginBranch(branch)) {
    throw new GitRuntimeError('git.ref_invalid', 'The selected DSH origin branch is invalid.')
  }
  const isMaster = branch === 'master'
  // Fetch master by URL so local remote.origin.tagOpt cannot force all tags.
  // Git auto-follows tags whose targets arrive in this fetch or already exist locally.
  const source = isMaster ? await readOriginUrl(gitExecutable, repository) : 'origin'
  await runText(
    gitExecutable,
    launcherGitArguments([
      '-C',
      repository,
      'fetch',
      '--progress',
      '--no-recurse-submodules',
      '--no-prune',
      '--no-prune-tags',
      '--refmap=',
      ...(isMaster ? [] : ['--no-tags']),
      '--',
      source,
      `+${REMOTE_HEAD_PREFIX}${branch}:${ORIGIN_TRACKING_PREFIX}${branch}`
    ]),
    { onOutput }
  )
}

async function readOriginUrl(gitExecutable: string, repository: string): Promise<string> {
  const url = (
    await runText(
      gitExecutable,
      launcherGitArguments(['-C', repository, 'remote', 'get-url', 'origin'])
    )
  ).replace(/\r?\n$/u, '')
  if (/[\r\n]/u.test(url) || (!url.includes(':') && !nodePath.isAbsolute(url))) {
    throw new GitRuntimeError('git.remote_invalid', 'The DSH origin URL is invalid.')
  }
  return url
}

function parseBranchTips(
  output: string,
  prefix: string,
  withSymbolicRef: boolean
): ReadonlyMap<string, string> {
  const branchTips = new Map<string, string>()
  const lines = output.split(/\r?\n/u)
  if (lines.at(-1) === '') lines.pop()
  const expectedColumns = withSymbolicRef ? 3 : 2
  for (const line of lines) {
    const columns = line.split('\t')
    const [commit, reference, symbolicRef] = columns
    if (
      columns.length !== expectedColumns ||
      commit === undefined ||
      !/^[0-9a-f]{40}$/u.test(commit) ||
      !reference?.startsWith(prefix)
    ) {
      throw invalidBranchObservation()
    }
    const branch = reference.slice(prefix.length)
    if (symbolicRef || !isLauncherOriginBranch(branch)) continue
    if (branchTips.has(branch)) throw invalidBranchObservation()
    branchTips.set(branch, commit)
  }
  return new Map([...branchTips].sort(([left], [right]) => left.localeCompare(right)))
}

function invalidBranchObservation(): GitRuntimeError {
  return new GitRuntimeError(
    'git.ref_invalid',
    'The DSH origin returned an invalid branch listing.'
  )
}
