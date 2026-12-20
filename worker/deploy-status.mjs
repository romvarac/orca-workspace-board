// Whether a merged request has been deployed to the environment the person named, read from
// GitHub deployments or GitLab environments with `gh` or `glab` and their own sign-in. Replies
// are kept small with `--jq` where gh allows it, and parsed strictly: anything unexpected throws.
import { findTool, run, toolError, toolFailure } from './cli.mjs'
import { belongsTo, columnFor, doneColumn } from './board-state.mjs'
import { canCheck } from './pr-status.mjs'

export const DEPLOY_TTL_MS = 15 * 60 * 1000
export const DEPLOY_RECENT_MS = 14 * 24 * 60 * 60 * 1000

const SAFE_ENVIRONMENT = /^[A-Za-z0-9._-]{1,60}$/
const SHA = /^[0-9a-f]{40}$/
const GITHUB_FAILED = new Set(['failure', 'error'])
// `inactive`: a successful deployment that a newer one replaced.
const GITHUB_DEPLOYED = new Set(['success', 'inactive'])
const GITLAB_FAILED = new Set(['failed', 'canceled'])
const GITLAB_NONE = new Set(['skipped'])

/** An environment name is only put into an API query when it has no space or query characters. */
export function isSafeEnvironment(name) {
  return typeof name === 'string' && SAFE_ENVIRONMENT.test(name)
}

/**
 * Whether the card is one whose deploy status is worth showing: a merged request on this machine,
 * in the Done column of a board that holds it since less than 14 days. A card that is not has no
 * deploy line, so its cached answer is dropped.
 */
export function deployEligible(state, ws, now) {
  if (!canCheck(ws) || ws.pr?.state !== 'MERGED') return false
  return state.boards.some((board) => {
    if (!belongsTo(board, ws) || columnFor(board, ws) !== doneColumn(board)) return false
    const placedAt = board.placedAt[ws.id]
    return typeof placedAt === 'number' && now - placedAt <= DEPLOY_RECENT_MS
  })
}

/** Whether the status should be read now: the card is eligible and was not read in the last 15 minutes. */
export function deployDue(state, ws, cached, now) {
  if (cached && now - cached.at < DEPLOY_TTL_MS) return false
  return deployEligible(state, ws, now)
}

/**
 * The cache entry after a read attempt: `read` is `{ deploy, sha, number }` (a null `deploy` is a
 * real answer: no deployment) or undefined when the read failed. A failure keeps the previous
 * answer for the same environment but still moves `at`, so a failing read is retried every 15
 * minutes, not every poll. `sha` and `number` are the merge commit and the request it belongs to.
 */
export function nextDeployEntry(prev, read, environment, now) {
  if (read) return { deploy: read.deploy && { ...read.deploy, environment }, environment, sha: read.sha, number: read.number, at: now }
  const same = prev?.environment === environment
  return { deploy: same ? prev.deploy : null, environment, sha: prev?.sha ?? null, number: prev?.number ?? null, at: now }
}

/** The merge commit already read for this request, or null (a different request is read again). */
export function knownMergeSha(prev, number) {
  return prev?.number === number && prev.sha ? prev.sha : null
}

function timeOf(text) {
  const at = Date.parse(text)
  if (Number.isNaN(at)) throw new Error(`Unexpected time in deployment reply: ${String(text).slice(0, 80)}`)
  return at
}

/**
 * The newest status of a GitHub deployment, as `{"state", "created_at"}` JSON; empty when the
 * deployment has no status yet (still waiting).
 */
export function deployFromGithub(statusJson) {
  if (!statusJson.trim()) return { state: 'pending', at: null }
  let status
  try {
    status = JSON.parse(statusJson)
  } catch {
    throw new Error(`Unexpected deployment status: ${statusJson.slice(0, 80)}`)
  }
  if (typeof status?.state !== 'string' || typeof status.created_at !== 'string') {
    throw new Error(`Unexpected deployment status: ${statusJson.slice(0, 80)}`)
  }
  const state = GITHUB_DEPLOYED.has(status.state) ? 'deployed' : GITHUB_FAILED.has(status.state) ? 'failed' : 'pending'
  return { state, at: timeOf(status.created_at) }
}

/** The deployment of `mergeSha` in a GitLab deployments list; null when the list is empty. */
export function deployFromGitlab(deploymentsJson, mergeSha) {
  let list
  try {
    list = JSON.parse(deploymentsJson)
  } catch {
    list = null
  }
  if (!Array.isArray(list)) throw new Error(`Unexpected deployments list: ${deploymentsJson.slice(0, 80)}`)
  if (!list.length) return null
  const found = list.find((d) => d?.sha === mergeSha)
  if (!found) return { state: 'none', at: null }
  if (typeof found.status !== 'string' || typeof found.updated_at !== 'string') throw new Error('Unexpected deployment entry')
  const state = found.status === 'success' ? 'deployed' : GITLAB_FAILED.has(found.status) ? 'failed' : GITLAB_NONE.has(found.status) ? 'none' : 'pending'
  return { state, at: state === 'none' ? null : timeOf(found.updated_at) }
}

async function readGithub(ws, path, environment, number, known) {
  const env = encodeURIComponent(environment)
  const sha = known ?? (await run(path, ['pr', 'view', String(number), '--json', 'mergeCommit', '--jq', '.mergeCommit.oid'], ws.path)).trim()
  if (!SHA.test(sha)) throw new Error(`No merge commit for #${number}`)
  const api = (url, jq) => run(path, ['api', url, '--jq', jq], ws.path).then((out) => out.trim())
  const id = await api(`repos/{owner}/{repo}/deployments?environment=${env}&sha=${sha}&per_page=1`, '.[0].id // empty')
  if (!id) {
    const count = await api(`repos/{owner}/{repo}/deployments?environment=${env}&per_page=1`, 'length')
    if (!/^[01]$/.test(count)) throw new Error(`Unexpected deployment count: ${count.slice(0, 80)}`)
    return { deploy: count === '0' ? null : { state: 'none', at: null }, sha }
  }
  if (!/^\d+$/.test(id)) throw new Error(`Unexpected deployment id: ${id.slice(0, 80)}`)
  return { deploy: deployFromGithub(await api(`repos/{owner}/{repo}/deployments/${id}/statuses?per_page=1`, '(.[0] // empty) | {state, created_at}')), sha }
}

async function readGitlab(ws, path, environment, number, known) {
  let sha = known
  if (!sha) {
    const mr = JSON.parse(await run(path, ['api', `projects/:id/merge_requests/${number}`], ws.path))
    sha = mr.merge_commit_sha || mr.squash_commit_sha
    // Fast-forward merges have neither: no commit to look for, so no card line.
    if (!sha) return { deploy: null, sha: null }
    if (!SHA.test(sha)) throw new Error(`Unexpected merge commit for !${number}`)
  }
  const url = `projects/:id/deployments?environment=${encodeURIComponent(environment)}&order_by=updated_at&sort=desc&per_page=20`
  return { deploy: deployFromGitlab(await run(path, ['api', url], ws.path), sha), sha }
}

/**
 * Whether the merged request `pr` of the workspace is deployed to `environment`: `{ deploy, sha }`
 * with the merge commit read (reused from `knownSha` when given). `deploy` is null when the
 * environment has never had a deployment, or the merge left no commit to look for. Throws on tool or API failures; the caller keeps the
 * previous value.
 */
export async function readDeploy(ws, provider, environment, pr, knownSha) {
  const tool = provider === 'gitlab' ? 'glab' : 'gh'
  const path = await findTool(tool)
  if (!path) throw toolError(tool, 'missing')
  try {
    return await (provider === 'gitlab' ? readGitlab : readGithub)(ws, path, environment, pr.number, knownSha)
  } catch (error) {
    throw toolFailure(tool, error)
  }
}
