// Gathers what reviewers and CI said about a workspace's pull or merge request, for Fix it. Each
// comment says whether its author can write to the repo (`trusted`); only those are picked by
// default. The prompt itself is built in ./fix-prompt.mjs, where the person sees and edits it.
import { findTool, run, toolError } from './cli.mjs'

const MAX_COMMENTS = 30
const MAX_MEMBER_LOOKUPS = 20
// GitLab access levels: 30 Developer, 40 Maintainer, 50 Owner.
const GITLAB_WRITE_ACCESS = 30
// GitHub author associations of people who can write to the repo.
const GITHUB_WRITERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])
const FAILED = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'])

const writer = (association) => GITHUB_WRITERS.has(String(association ?? '').toUpperCase())

/** GitHub: reviews asking for changes, inline comments, and failing checks. */
export function githubFeedback(view, inline) {
  const comments = []
  ;(view?.reviews ?? []).forEach((r, i) => {
    if (String(r.state).toUpperCase() === 'CHANGES_REQUESTED' && r.body?.trim()) {
      comments.push({ id: `r-${i}`, author: r.author?.login ?? '', trusted: writer(r.authorAssociation), body: r.body })
    }
  })
  for (const c of Array.isArray(inline) ? inline : []) {
    if (!c?.body?.trim()) continue
    comments.push({
      id: `c-${c.id}`,
      author: c.user?.login ?? '',
      trusted: writer(c.author_association),
      path: c.path ?? '',
      line: Number.isInteger(c.line) ? c.line : Number.isInteger(c.original_line) ? c.original_line : null,
      body: c.body
    })
  }
  const checks = (view?.statusCheckRollup ?? [])
    .filter((c) => FAILED.has(String(c.conclusion || c.state || '').toUpperCase()))
    .map((c) => ({ name: c.name || c.context || 'check', url: c.detailsUrl || c.targetUrl || '' }))
  return { kind: 'PR', number: view?.number, url: view?.url ?? '', comments: comments.slice(-MAX_COMMENTS), checks }
}

/**
 * GitLab: unresolved discussion notes and the failed jobs of the head pipeline. `accessById` maps
 * author id to their project access level; anyone missing from it is an outside contributor.
 */
export function gitlabFeedback(mr, discussions, failedJobs, accessById = new Map()) {
  const comments = []
  for (const d of Array.isArray(discussions) ? discussions : []) {
    for (const n of d?.notes ?? []) {
      if (n.system || !n.resolvable || n.resolved || !n.body?.trim()) continue
      comments.push({
        id: `n-${n.id}`,
        author: n.author?.username ?? '',
        trusted: (accessById.get(n.author?.id) ?? 0) >= GITLAB_WRITE_ACCESS,
        path: n.position?.new_path ?? '',
        line: Number.isInteger(n.position?.new_line) ? n.position.new_line : null,
        body: n.body
      })
    }
  }
  const checks = (Array.isArray(failedJobs) ? failedJobs : []).map((j) => ({ name: [j.stage, j.name].filter(Boolean).join(' / '), url: j.web_url ?? '' }))
  return { kind: 'MR', number: mr?.iid, url: mr?.web_url ?? '', comments: comments.slice(-MAX_COMMENTS), checks }
}

/** Ids of the comments picked by default: those from people who can write to the repo. */
export function defaultPicks(feedback) {
  return feedback.comments.filter((c) => c.trusted).map((c) => c.id)
}

const json = async (tool, args, cwd) => JSON.parse(await run(tool, args, cwd))
const noRequest = (kind) => ({ kind, number: null, url: '', comments: [], checks: [] })

async function readGithub(ws) {
  const gh = await findTool('gh')
  if (!gh) throw toolError('gh', 'missing')
  let view
  try {
    view = await json(gh, ['pr', 'view', '--json', 'number,url,reviews,statusCheckRollup'], ws.path)
  } catch (error) {
    if (`${error.stderr ?? ''}${error.message ?? ''}`.toLowerCase().includes('no pull requests found')) return noRequest('PR')
    throw error
  }
  const inline = await json(gh, ['api', `repos/{owner}/{repo}/pulls/${Number(view.number)}/comments?per_page=100`], ws.path).catch(() => [])
  return githubFeedback(view, inline)
}

async function readGitlab(ws) {
  const glab = await findTool('glab')
  if (!glab) throw toolError('glab', 'missing')
  const [latest] = await json(glab, ['api', 'projects/:id/merge_requests?source_branch=:branch&state=opened&per_page=1'], ws.path)
  if (!latest) return noRequest('MR')
  const iid = Number(latest.iid)
  const mr = await json(glab, ['api', `projects/:id/merge_requests/${iid}`], ws.path)
  const discussions = await json(glab, ['api', `projects/:id/merge_requests/${iid}/discussions?per_page=100`], ws.path).catch(() => [])
  const pipelineId = Number(mr.head_pipeline?.id)
  const jobs = pipelineId
    ? await json(glab, ['api', `projects/:id/pipelines/${pipelineId}/jobs?scope[]=failed&per_page=50`], ws.path).catch(() => [])
    : []
  // Look up each commenter's access to the project; a failed lookup counts as no access.
  const authorIds = [...new Set(discussions.flatMap((d) => (d.notes ?? []).map((n) => n.author?.id)).filter(Number.isInteger))]
  const accessById = new Map()
  for (const id of authorIds.slice(0, MAX_MEMBER_LOOKUPS)) {
    try {
      const member = await json(glab, ['api', `projects/:id/members/all/${id}`], ws.path)
      accessById.set(id, Number(member.access_level) || 0)
    } catch {}
  }
  return gitlabFeedback(mr, discussions, jobs, accessById)
}

/** Reads the feedback for a workspace whose provider is `github` or `gitlab`. */
export async function readFeedback(ws, provider) {
  if (provider === 'github') return readGithub(ws)
  if (provider === 'gitlab') return readGitlab(ws)
  return null
}
