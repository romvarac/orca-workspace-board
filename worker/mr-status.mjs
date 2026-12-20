// Merge request status from GitLab (gitlab.com or a company's own GitLab), read with the `glab`
// command line tool and the person's own `glab` sign-in.
import { findTool, run, toolError } from './cli.mjs'
import { readDefaultBranch } from './default-branch.mjs'

// `glab api` fills in :id (this repo's project) and :branch (the branch checked out here), so no
// branch name is ever put into a URL by this code. The list finds merged and closed MRs too,
// which `glab mr view` can miss. It holds up to 20, newest first, because the newest may target
// the dev branch and `pickProdMr` takes the newest one into the default branch.
const LATEST_MR = 'projects/:id/merge_requests?source_branch=:branch&order_by=updated_at&sort=desc&per_page=20'

const MERGE_STATUS_LABEL = {
  not_approved: 'Approval required',
  mergeable: 'Ready to merge',
  discussions_not_resolved: 'Open threads',
  conflict: 'Conflicts',
  need_rebase: 'Needs rebase',
  broken_status: 'Conflicts'
}
const PIPELINE_RUNNING = new Set(['created', 'waiting_for_resource', 'preparing', 'pending', 'running', 'scheduled'])

/** One word for a pipeline: failing, running, passing, or none. */
export function pipelineChecks(pipeline) {
  const status = String(pipeline?.status ?? '').toLowerCase()
  if (status === 'success') return 'passing'
  if (status === 'failed') return 'failing'
  if (PIPELINE_RUNNING.has(status)) return 'running'
  return 'none'
}

/** The fields the board shows, from GitLab's merge request object. */
export function toMr(raw) {
  if (!raw || typeof raw.iid !== 'number') return null
  const gitlabState = String(raw.state ?? '').toLowerCase()
  const state = gitlabState === 'merged' ? 'MERGED' : gitlabState === 'opened' ? 'OPEN' : 'CLOSED'
  let label = 'Open'
  if (state === 'MERGED') label = 'Merged'
  else if (state === 'CLOSED') label = 'Closed'
  else if (raw.draft || raw.work_in_progress) label = 'Draft'
  else label = MERGE_STATUS_LABEL[raw.detailed_merge_status] ?? 'Open'
  const url = typeof raw.web_url === 'string' && raw.web_url.startsWith('https://') ? raw.web_url : null
  return { kind: 'MR', number: raw.iid, state, label, url, checks: state === 'OPEN' ? pipelineChecks(raw.head_pipeline ?? raw.pipeline) : 'none' }
}

function glabFailure(error) {
  const text = `${error.stderr ?? ''} ${error.message ?? ''}`.toLowerCase()
  if (text.includes('401') || text.includes('unauthorized') || text.includes('glab auth login') || text.includes('no token')) {
    return toolError('glab', 'auth')
  }
  return error
}

/** The newest MR (list is newest first) that targets the default branch, or null. */
export function pickProdMr(list, defaultBranch) {
  return list.find((mr) => mr.target_branch === defaultBranch) ?? null
}

/**
 * The newest MR into the default branch whose source is the branch checked out in `ws.path`, or null when there is none.
 * Throws `toolError('glab', 'missing' | 'auth')` for problems the person should see.
 */
export async function readMr(ws) {
  const glab = await findTool('glab')
  if (!glab) throw toolError('glab', 'missing')
  let list
  try {
    list = JSON.parse(await run(glab, ['api', LATEST_MR], ws.path))
  } catch (error) {
    throw glabFailure(error)
  }
  if (!Array.isArray(list)) return null
  const latest = pickProdMr(list, await readDefaultBranch(ws, 'gitlab'))
  if (!latest) return null
  if (latest.state !== 'opened') return toMr(latest)
  // Only one MR's own page has its pipeline and merge status.
  try {
    return toMr(JSON.parse(await run(glab, ['api', `projects/:id/merge_requests/${Number(latest.iid)}`], ws.path)))
  } catch (error) {
    throw glabFailure(error)
  }
}
