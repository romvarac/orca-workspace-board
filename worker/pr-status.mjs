// Pull request status from GitHub, read with the `gh` command line tool and the person's own
// `gh` sign-in. Only for workspaces on this machine: gh needs the worktree's folder.
import { findTool, run, toolError } from './cli.mjs'
import { readDefaultBranch } from './default-branch.mjs'
import { parseHandoff } from './handoff.mjs'

const GH_FIELDS = 'number,state,isDraft,reviewDecision,url,statusCheckRollup,body'
const WSL_PREFIXES = ['\\\\wsl.localhost\\', '\\\\wsl$\\', '//wsl.localhost/']

const FAILED = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'])

/** Whether gh can read this workspace: a worktree on this machine, not inside WSL. */
export function canCheck(ws) {
  if (ws.kind !== 'worktree' || !ws.branch) return false
  if (ws.hostId && ws.hostId !== 'local') return false
  const path = String(ws.path ?? '').toLowerCase()
  return !WSL_PREFIXES.some((p) => path.startsWith(p))
}

/** One word for a PR's checks: failing, running, passing, or none. */
export function summarizeChecks(rollup) {
  if (!Array.isArray(rollup) || rollup.length === 0) return 'none'
  let running = false
  for (const item of rollup) {
    // A CheckRun has status + conclusion; a commit StatusContext has only state.
    const result = String(item?.conclusion || item?.state || '').toUpperCase()
    const completed = item?.status
      ? String(item.status).toUpperCase() === 'COMPLETED'
      : result !== '' && result !== 'PENDING' && result !== 'EXPECTED'
    if (completed && FAILED.has(result)) return 'failing'
    if (!completed) running = true
  }
  return running ? 'running' : 'passing'
}

/** The fields the board shows, from `gh pr view --json`. */
export function toPr(raw) {
  if (!raw || typeof raw.number !== 'number') return null
  const state = String(raw.state ?? '').toUpperCase()
  const review = String(raw.reviewDecision ?? '').toUpperCase()
  let label = 'Open'
  if (state === 'MERGED') label = 'Merged'
  else if (state === 'CLOSED') label = 'Closed'
  else if (raw.isDraft) label = 'Draft'
  else if (review === 'APPROVED') label = 'Approved'
  else if (review === 'CHANGES_REQUESTED') label = 'Changes requested'
  else if (review === 'REVIEW_REQUIRED') label = 'Review required'
  const url = typeof raw.url === 'string' && raw.url.startsWith('https://') ? raw.url : null
  return { kind: 'PR', number: raw.number, state, label, url, checks: state === 'OPEN' ? summarizeChecks(raw.statusCheckRollup) : 'none', handoff: parseHandoff(raw.body) }
}

/** The newest PR (list is newest first) from this repo that targets the default branch, or null. */
export function pickProdPr(list, defaultBranch) {
  return list.find((pr) => pr.baseRefName === defaultBranch && pr.isCrossRepository !== true) ?? null
}

/**
 * The newest PR into the default branch whose head is the branch checked out in `ws.path`, or null when there is none.
 * Throws `toolError('gh', 'missing' | 'auth')` for problems the person should see.
 */
export async function readPr(ws) {
  const gh = await findTool('gh')
  if (!gh) throw toolError('gh', 'missing')
  try {
    // `--head` takes the local branch name, which is how Orca names worktree branches. It matches
    // by name across forks too, so `pickProdPr` drops fork PRs (isCrossRepository). The newest may
    // target the dev branch, so list lightly, pick, then read only the picked PR in full.
    const list = JSON.parse(await run(gh, ['pr', 'list', '--head', ws.branch, '--state', 'all', '--limit', '20', '--json', 'number,baseRefName,isCrossRepository'], ws.path))
    const latest = pickProdPr(Array.isArray(list) ? list : [], await readDefaultBranch(ws, 'github'))
    if (!latest) return null
    return toPr(JSON.parse(await run(gh, ['pr', 'view', String(Number(latest.number)), '--json', GH_FIELDS], ws.path)))
  } catch (error) {
    const text = `${error.stderr ?? ''} ${error.message ?? ''}`.toLowerCase()
    if (text.includes('no pull requests found') || text.includes('none of the git remotes') || text.includes('not a git repository')) return null
    if (text.includes('gh auth login') || text.includes('authentication')) throw toolError('gh', 'auth')
    throw error
  }
}
