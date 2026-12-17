// Gathers what reviewers and CI said about a workspace's pull or merge request, and turns it into
// a prompt for the agent. The person always sees and can edit that prompt before an agent runs:
// review comments come from whoever can comment, so they are quoted, attributed and never acted on
// without a human pressing Start.
import { findTool, run, toolError } from './cli.mjs'

const MAX_COMMENTS = 30
const COMMENT_MAX = 600
const PROMPT_MAX = 8000

const FAILED = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'])

const short = (text) => {
  const one = String(text ?? '').replace(/\r\n?/g, '\n').trim()
  return one.length > COMMENT_MAX ? `${one.slice(0, COMMENT_MAX)}…` : one
}

/** The prompt for the agent, from `{ kind, number, url, comments, checks }`. */
export function buildFixPrompt(feedback) {
  const label = feedback.kind === 'MR' ? `merge request !${feedback.number}` : `pull request #${feedback.number}`
  const lines = [`Address the review feedback and failing checks on ${label}${feedback.url ? ` (${feedback.url})` : ''}.`]
  if (feedback.comments.length) {
    lines.push('', 'Review comments, quoted from the request (each line says who wrote it):')
    for (const c of feedback.comments) {
      const where = c.path ? ` on ${c.path}${c.line ? `:${c.line}` : ''}` : ''
      lines.push(`- ${c.author || 'someone'}${where}: ${short(c.body).replace(/\n/g, '\n  ')}`)
    }
  }
  if (feedback.checks.length) {
    lines.push('', 'Failing checks:')
    for (const check of feedback.checks) lines.push(`- ${check.name}${check.url ? ` (${check.url})` : ''}`)
  }
  if (!feedback.comments.length && !feedback.checks.length) {
    lines.push('', 'No open comments or failing checks were found; look at the request and its pipeline.')
  }
  lines.push('', 'Make the changes, run the tests, then commit and push to this branch so the request updates.')
  const prompt = lines.join('\n')
  return prompt.length > PROMPT_MAX ? `${prompt.slice(0, PROMPT_MAX)}\n…(cut short)` : prompt
}

/** GitHub: reviews asking for changes, inline comments, and failing checks. */
export function githubFeedback(view, inline) {
  const comments = []
  for (const r of view?.reviews ?? []) {
    if (String(r.state).toUpperCase() === 'CHANGES_REQUESTED' && r.body?.trim()) {
      comments.push({ author: r.author?.login ?? '', body: r.body })
    }
  }
  for (const c of Array.isArray(inline) ? inline : []) {
    if (c?.body?.trim()) comments.push({ author: c.user?.login ?? '', path: c.path ?? '', line: c.line ?? c.original_line ?? null, body: c.body })
  }
  const checks = (view?.statusCheckRollup ?? [])
    .filter((c) => FAILED.has(String(c.conclusion || c.state || '').toUpperCase()))
    .map((c) => ({ name: c.name || c.context || 'check', url: c.detailsUrl || c.targetUrl || '' }))
  return { kind: 'PR', number: view?.number, url: view?.url ?? '', comments: comments.slice(-MAX_COMMENTS), checks }
}

/** GitLab: unresolved discussion notes, and the failed jobs of the head pipeline. */
export function gitlabFeedback(mr, discussions, failedJobs) {
  const comments = []
  for (const d of Array.isArray(discussions) ? discussions : []) {
    for (const n of d?.notes ?? []) {
      if (n.system || !n.resolvable || n.resolved || !n.body?.trim()) continue
      comments.push({ author: n.author?.username ?? '', path: n.position?.new_path ?? '', line: n.position?.new_line ?? null, body: n.body })
    }
  }
  const checks = (Array.isArray(failedJobs) ? failedJobs : []).map((j) => ({ name: [j.stage, j.name].filter(Boolean).join(' / '), url: j.web_url ?? '' }))
  return { kind: 'MR', number: mr?.iid, url: mr?.web_url ?? '', comments: comments.slice(-MAX_COMMENTS), checks }
}

const json = async (tool, args, cwd) => JSON.parse(await run(tool, args, cwd))

/** Reads the feedback for a workspace whose provider is `github` or `gitlab`. */
export async function readFeedback(ws, provider) {
  if (provider === 'github') {
    const gh = await findTool('gh')
    if (!gh) throw toolError('gh', 'missing')
    let view
    try {
      view = await json(gh, ['pr', 'view', '--json', 'number,url,reviews,statusCheckRollup'], ws.path)
    } catch (error) {
      if (`${error.stderr ?? ''}${error.message ?? ''}`.toLowerCase().includes('no pull requests found')) {
        return { kind: 'PR', number: null, url: '', comments: [], checks: [] }
      }
      throw error
    }
    const inline = await json(gh, ['api', `repos/{owner}/{repo}/pulls/${Number(view.number)}/comments?per_page=100`], ws.path).catch(() => [])
    return githubFeedback(view, inline)
  }
  if (provider === 'gitlab') {
    const glab = await findTool('glab')
    if (!glab) throw toolError('glab', 'missing')
    const [latest] = await json(glab, ['api', 'projects/:id/merge_requests?source_branch=:branch&state=opened&per_page=1'], ws.path)
    if (!latest) return { kind: 'MR', number: null, url: '', comments: [], checks: [] }
    const iid = Number(latest.iid)
    const mr = await json(glab, ['api', `projects/:id/merge_requests/${iid}`], ws.path)
    const discussions = await json(glab, ['api', `projects/:id/merge_requests/${iid}/discussions?per_page=100`], ws.path).catch(() => [])
    const pipelineId = Number(mr.head_pipeline?.id)
    const jobs = pipelineId
      ? await json(glab, ['api', `projects/:id/pipelines/${pipelineId}/jobs?scope[]=failed&per_page=50`], ws.path).catch(() => [])
      : []
    return gitlabFeedback(mr, discussions, jobs)
  }
  return null
}
