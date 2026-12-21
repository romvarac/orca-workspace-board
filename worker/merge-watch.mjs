// After a merge from the board, watch the merge commit's CI on the default branch for an hour,
// and offer a Revert when it turns red. Only squash and merge-commit merges are watched: after a
// rebase merge the "merge commit" is the request's last commit, so neither "its parent was already
// red" nor reverting one commit would be right. Read with `gh`/`glab` and the person's own sign-in.
import { findTool, run, toolError, toolFailure } from './cli.mjs'
import { summarizeChecks } from './pr-status.mjs'
import { pipelineChecks } from './mr-status.mjs'

export const WATCH_MS = 60 * 60 * 1000
export const WATCH_POLL_MS = 5 * 60 * 1000
const SHA = /^[0-9a-f]{40}$/
const WATCHED_METHODS = new Set(['squash', 'merge'])

/** Starts watching the default branch after `pr` merged with `method`; a rebase merge is not watched. */
export function startWatch(state, workspaceId, pr, method, now) {
  if (!WATCHED_METHODS.has(method) || !pr) return
  state.mergeWatches ??= {}
  state.mergeWatches[workspaceId] = { number: pr.number, kind: pr.kind, method, sha: null, at: now, checkedAt: now, state: 'watching' }
}

/** Whether the watch should read CI now. */
export function watchDue(entry, now) {
  return entry?.state === 'watching' && now - entry.checkedAt >= WATCH_POLL_MS
}

/**
 * The watch after a read: `read` is `{ head, parent, sha }` (each a checks word), or undefined
 * when the read failed, which waits for the next poll. Either way it ends after the hour.
 */
export function nextWatch(entry, read, now) {
  if (!read) return { ...entry, checkedAt: now, state: now - entry.at >= WATCH_MS ? 'expired' : entry.state }
  const next = { ...entry, sha: read.sha, checkedAt: now }
  if (!read.sha) return { ...next, state: 'expired' }
  if (read.head === 'passing') return { ...next, state: 'green' }
  if (read.head === 'failing') return { ...next, state: read.parent === 'failing' ? 'red-before' : 'red' }
  return { ...next, state: now - entry.at >= WATCH_MS ? 'expired' : 'watching' }
}

/** The history line for a watch that ended, or null while it runs. */
export function watchLine(entry) {
  const name = `${entry.kind === 'MR' ? 'MR !' : 'PR #'}${entry.number}`
  if (entry.state === 'green') return `Default branch green after ${name}`
  if (entry.state === 'red') return `Default branch red after ${name}`
  if (entry.state === 'red-before') return `Default branch was already red before ${name}`
  if (entry.state === 'expired') return `No CI result for ${name} within an hour`
  return null
}

/**
 * Marks a red watch as reverted and answers what to revert. Only once: after it the Needs
 * attention row is gone and a second Revert is refused, so one red merge starts one revert.
 */
export function beginRevert(state, workspaceId) {
  const watch = state.mergeWatches?.[workspaceId]
  if (watch?.state !== 'red' || !watch.sha) throw Object.assign(new Error('The default branch is not red after this merge, or a revert already started'), { code: 'conflict' })
  state.mergeWatches[workspaceId] = { ...watch, state: 'reverted' }
  return { number: watch.number, kind: watch.kind, sha: watch.sha }
}

/** What the agent is told when the person presses Revert. Only a checked sha and number go in. */
export function revertPrompt(sha, number) {
  if (typeof sha !== 'string' || !SHA.test(sha)) throw Object.assign(new Error('Bad commit'), { code: 'invalid_params' })
  if (!Number.isInteger(number) || number <= 0) throw Object.assign(new Error('Bad request number'), { code: 'invalid_params' })
  return `Revert commit ${sha} (the merge of #${number}) on this new branch, which starts from the default branch: run git revert -m 1 ${sha} if it is a merge commit, else git revert ${sha}. Run the project's checks, push, and open a pull request into the default branch titled "Revert #${number}". Do not push to the default branch itself.`
}

/**
 * One checks word from `gh api .../check-runs --jq '[.check_runs[] | {status, conclusion}]'`.
 * Cancelled runs are left out: a later merge often cancels the earlier one's run on the default
 * branch, and that says nothing about this merge.
 */
export function checksFromGithub(json) {
  const runs = JSON.parse(json)
  if (!Array.isArray(runs)) throw new Error(`Unexpected check runs: ${String(json).slice(0, 80)}`)
  return summarizeChecks(runs.filter((r) => String(r?.conclusion ?? '').toLowerCase() !== 'cancelled'))
}

/** The pipeline word and first parent of a GitLab commit (`projects/:id/repository/commits/<sha>`). */
export function commitFromGitlab(json) {
  const commit = JSON.parse(json)
  if (!commit || typeof commit !== 'object' || Array.isArray(commit)) throw new Error(`Unexpected commit: ${String(json).slice(0, 80)}`)
  const parent = Array.isArray(commit.parent_ids) && SHA.test(commit.parent_ids[0] ?? '') ? commit.parent_ids[0] : null
  return { checks: pipelineChecks(commit.last_pipeline), parent }
}

async function readGithub(ws, gh, number, known) {
  const api = (args) => run(gh, args, ws.path).then((out) => out.trim())
  const sha = known ?? await api(['pr', 'view', String(number), '--json', 'mergeCommit', '--jq', '.mergeCommit.oid'])
  if (!SHA.test(sha)) return { head: 'none', parent: 'none', sha: null }
  const checksOf = async (commit) => checksFromGithub(await api(['api', `repos/{owner}/{repo}/commits/${commit}/check-runs?per_page=100`, '--jq', '[.check_runs[] | {status, conclusion}]']))
  const head = await checksOf(sha)
  if (head !== 'failing') return { head, parent: 'none', sha }
  const parent = await api(['api', `repos/{owner}/{repo}/commits/${sha}`, '--jq', '.parents[0].sha'])
  return { head, parent: SHA.test(parent) ? await checksOf(parent) : 'none', sha }
}

async function readGitlab(ws, glab, number, known) {
  const api = async (url) => run(glab, ['api', url], ws.path)
  let sha = known
  if (!sha) {
    const mr = JSON.parse(await api(`projects/:id/merge_requests/${number}`))
    sha = mr.merge_commit_sha || mr.squash_commit_sha || null
  }
  if (!sha || !SHA.test(sha)) return { head: 'none', parent: 'none', sha: null }
  const commit = commitFromGitlab(await api(`projects/:id/repository/commits/${sha}`))
  if (commit.checks !== 'failing' || !commit.parent) return { head: commit.checks, parent: 'none', sha }
  return { head: commit.checks, parent: commitFromGitlab(await api(`projects/:id/repository/commits/${commit.parent}`)).checks, sha }
}

/**
 * The merge commit's CI and, when it failed, its parent's: `{ head, parent, sha }`. `sha` is null
 * when the merge left no commit to watch. Throws on tool or API failures; the caller keeps waiting.
 */
export async function readMainChecks(ws, provider, number, knownSha) {
  const tool = provider === 'gitlab' ? 'glab' : 'gh'
  const path = await findTool(tool)
  if (!path) throw toolError(tool, 'missing')
  try {
    return await (provider === 'gitlab' ? readGitlab : readGithub)(ws, path, String(Number(number)), knownSha)
  } catch (error) {
    throw toolFailure(tool, error)
  }
}
