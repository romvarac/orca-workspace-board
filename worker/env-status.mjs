// Whether a workspace's feature branch is already in the team's dev branch, read with `gh` or
// `glab` and the person's own sign-in. Only commit SHAs are fetched, never diffs, so every reply
// stays small. Nothing here does `git fetch`.
import { findTool, run, toolError, toolFailure } from './cli.mjs'
import { readDefaultBranch } from './default-branch.mjs'

export const DEV_BRANCH_TTL_MS = 30 * 60 * 1000

// GitHub's compare lists at most 250 commits; one GitLab page holds 100. A list that reaches its
// cap may have lost commits, and a lost own commit would read as "in dev".
export const GITHUB_COMMIT_CAP = 250
export const GITLAB_COMMIT_CAP = 100

const SAFE_BRANCH = /^[A-Za-z0-9._/-]{1,200}$/
const SHA = /^[0-9a-f]{40}$/
const branchLists = new Map()

/** A branch name is only put into an API path or query when it has no space or query characters. */
export function isSafeBranch(name) {
  return typeof name === 'string' && SAFE_BRANCH.test(name) && !name.includes('..')
}

/** The dev branch to compare with: `auto` takes the one slash-free branch ending in `dev`. */
export function resolveDevBranch(setting, branches, ownBranch) {
  if (setting !== 'auto') return { branch: setting, problem: '', candidates: [] }
  const candidates = branches.filter((name) => name.endsWith('dev') && !name.includes('/') && name !== ownBranch)
  if (candidates.length === 1) return { branch: candidates[0], problem: '', candidates }
  return { branch: null, problem: candidates.length ? 'several' : 'none', candidates }
}

/** True when a list of `count` commits hit `cap`, so it may be cut short. */
export function isCutShort(count, cap) {
  return count >= cap
}

function tooMany(ws) {
  return new Error(`Too many commits to tell whether ${ws.branch} is on dev`)
}

/**
 * `own`: the feature's non-merge commits that the default branch lacks. `notInDev`: every commit
 * dev lacks, merge commits included. A merge of master into the feature is in `notInDev` but not
 * in `own`, so syncing with master after dev does not count as new work.
 */
export function toCheck(own, notInDev) {
  const missing = new Set(notInDev)
  const newCommits = own.filter((sha) => missing.has(sha)).length
  return { pushed: true, hasOwnCommits: own.length > 0, onDev: own.length > 0 && newCommits === 0, newCommits }
}

/**
 * The dev status after one read. `since` is when the current state began; for `on` it is the
 * arrival on dev, which `applyOnDev` and the attention row key on. A state that holds on the same
 * branch keeps its `since`, so a repeated read is not a change. `stale` keeps the arrival it came
 * from, and `stale` back to `on` is a new arrival.
 */
export function nextDev(prev, branch, check, now) {
  const before = prev && prev.branch === branch ? prev : null
  const base = { branch, newCommits: null, since: now, problem: '', candidates: [] }
  const keep = (state) => (before?.state === state ? before.since : now)
  if (!check.pushed) return { ...base, state: 'unpushed', since: keep('unpushed') }
  if (!check.hasOwnCommits) return { ...base, state: 'off', since: keep('off') }
  if (check.onDev) return { ...base, state: 'on', newCommits: 0, since: keep('on') }
  if (before && (before.state === 'on' || before.state === 'stale')) {
    return { ...base, state: 'stale', newCommits: check.newCommits, since: before.since }
  }
  return { ...base, state: 'off', since: keep('off') }
}

/** No dev branch to compare with (`auto` found several or none). Keeps `since` like `nextDev`. */
export function unknownDev(prev, resolved, now) {
  const since = prev?.state === 'unknown' ? prev.since : now
  return { branch: null, state: 'unknown', newCommits: null, since, problem: resolved.problem, candidates: resolved.candidates }
}

/** SHAs as `gh --jq` prints them, one per line. Anything else is an error body, not a list. */
export function parseShas(stdout) {
  const lines = stdout.split('\n').map((line) => line.trim()).filter(Boolean)
  for (const line of lines) if (!SHA.test(line)) throw new Error(`Unexpected line in commit list: ${line.slice(0, 80)}`)
  return lines
}

// gh and glab print "HTTP 404" or "404 Not Found" on stderr.
const isNotFound = (error) => /\b404\b/.test(error.stderr ?? '')

async function listBranches(ws, provider, tool, path) {
  const cached = branchLists.get(ws.project)
  if (cached && Date.now() - cached.at < DEV_BRANCH_TTL_MS) return cached.names
  // GitLab's search takes ^ and $ anchors: `dev$` keeps branches that merely contain "dev" from
  // pushing the real one off the single page.
  const names = provider === 'gitlab'
    ? JSON.parse(await run(path, ['api', 'projects/:id/repository/branches?search=dev$&per_page=100'], ws.path)).map((b) => b.name)
    : (await run(path, ['api', '--paginate', 'repos/{owner}/{repo}/branches?per_page=100', '--jq', '.[].name'], ws.path)).split('\n').filter(Boolean)
  branchLists.set(ws.project, { at: Date.now(), names })
  return names
}

async function checkGithub(ws, path, defaultBranch, devBranch) {
  // The first output line is the unfiltered commit count, so the cap test sees merge commits that
  // the filter drops from `own`.
  const compare = async (base, shas) => {
    const jq = `(.commits | length), (.commits[] | ${shas} | .sha)`
    const [count, ...rest] = (await run(path, ['api', `repos/{owner}/{repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(ws.branch)}`, '--jq', jq], ws.path)).split('\n')
    if (isCutShort(Number(count), GITHUB_COMMIT_CAP)) throw tooMany(ws)
    return parseShas(rest.join('\n'))
  }
  let own
  try {
    // Only this call's 404 means "not pushed".
    own = await compare(defaultBranch, 'select(.parents | length == 1)')
  } catch (error) {
    if (isNotFound(error)) return { pushed: false, hasOwnCommits: false, onDev: false, newCommits: 0 }
    throw error
  }
  return toCheck(own, await compare(devBranch, '.'))
}

async function checkGitlab(ws, path, defaultBranch, devBranch) {
  let head
  try {
    head = JSON.parse(await run(path, ['api', `projects/:id/repository/branches/${encodeURIComponent(ws.branch)}`], ws.path)).commit?.id
  } catch (error) {
    if (isNotFound(error)) return { pushed: false, hasOwnCommits: false, onDev: false, newCommits: 0 }
    throw error
  }
  if (!SHA.test(head ?? '')) throw new Error(`No head commit for ${ws.branch}`)
  // One page, no --paginate: glab's paginated output is not something to depend on.
  const commits = async (base) => {
    const list = JSON.parse(await run(path, ['api', `projects/:id/repository/commits?ref_name=${encodeURIComponent(base)}..${head}&per_page=${GITLAB_COMMIT_CAP}`], ws.path))
    if (isCutShort(list.length, GITLAB_COMMIT_CAP)) throw tooMany(ws)
    return list
  }
  const own = (await commits(defaultBranch)).filter((c) => c.parent_ids.length === 1).map((c) => c.id)
  return toCheck(own, (await commits(devBranch)).map((c) => c.id))
}

/**
 * Where the workspace's branch stands against the dev branch named by `setting` (`""` = off,
 * `auto`, or an exact name). Null when off. Throws on tool or API failures; the caller keeps the
 * previous value.
 */
export async function readDev(ws, provider, setting, prev) {
  if (!setting) return null
  const tool = provider === 'gitlab' ? 'glab' : 'gh'
  const path = await findTool(tool)
  if (!path) throw toolError(tool, 'missing')
  try {
    const resolved = resolveDevBranch(setting, setting === 'auto' ? await listBranches(ws, provider, tool, path) : [], ws.branch)
    if (!resolved.branch) {
      return unknownDev(prev, resolved, Date.now())
    }
    const defaultBranch = await readDefaultBranch(ws, provider)
    for (const [which, name] of [['dev', resolved.branch], ['workspace', ws.branch], ['default', defaultBranch]]) {
      if (!isSafeBranch(name)) throw new Error(`Unsafe branch name: ${which} (${String(name).slice(0, 80)})`)
    }
    const check = await (provider === 'gitlab' ? checkGitlab : checkGithub)(ws, path, defaultBranch, resolved.branch)
    return nextDev(prev, resolved.branch, check, Date.now())
  } catch (error) {
    throw toolFailure(tool, error)
  }
}
