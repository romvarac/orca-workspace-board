// Rules about pull and merge requests that the panel and the worker share: when a card is missing
// its request, and asking reviewers for one. Pure.
import { belongsTo } from './board-state.mjs'
import { HANDOFF_REQUEST } from './handoff.mjs'

// Branches a workspace may sit on without any wish for a pull request.
const DEFAULT_BRANCHES = new Set(['main', 'master', 'develop', 'dev', 'trunk'])
const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,38}(\/[A-Za-z0-9._-]{1,100})?$/
export const MAX_REVIEWERS = 10

export const ASK_FOR_PR_TEXT =
  `Please push this branch and open a pull request (merge request on GitLab) for it into the default branch, with a clear title and a description of what changed and how it was tested. ${HANDOFF_REQUEST}`

/**
 * Whether a workspace card should say "No PR yet": its request status was checked (`prChecked`)
 * and found none, it is not on a default branch, and its agent finished or the card sits in
 * In review. Not while the branch is on dev: it has no prod request yet by design.
 */
export function needsPr(ws, column) {
  if (!ws?.prChecked || ws.pr) return false
  if (!ws.branch || DEFAULT_BRANCHES.has(ws.branch.toLowerCase())) return false
  // Being tested on dev comes before the request into prod, so there is nothing to nag about yet.
  if (ws.dev?.state === 'on' || ws.dev?.state === 'stale') return false
  return ws.status?.state === 'done' || column === 'in-review'
}

/** Reviewer names from settings text: GitHub or GitLab usernames, or `org/team` on GitHub. */
export function cleanReviewers(value) {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/)
  const out = []
  for (const part of parts) {
    const name = String(part).trim().replace(/^@/, '')
    if (USERNAME.test(name) && !out.includes(name)) out.push(name)
  }
  return out.slice(0, MAX_REVIEWERS)
}

/** The command that asks `reviewers` to review request `number`, adding to any already asked. */
export function reviewerCommand(provider, number, reviewers) {
  if (!Number.isInteger(number) || number <= 0) throw Object.assign(new Error('Bad request number'), { code: 'invalid_params' })
  const names = cleanReviewers(reviewers)
  if (!names.length) throw Object.assign(new Error('No reviewers'), { code: 'invalid_params' })
  if (provider === 'github') return { tool: 'gh', args: ['pr', 'edit', String(number), '--add-reviewer', names.join(',')] }
  if (provider === 'gitlab') {
    // glab replaces the reviewer list unless each name starts with "+".
    return { tool: 'glab', args: ['mr', 'update', String(number), '--reviewer', names.map((n) => `+${n}`).join(',')] }
  }
  throw Object.assign(new Error('No signed-in GitHub or GitLab for this repo'), { code: 'invalid_params' })
}

/**
 * Which requests to ask reviewers for now: each open, non-draft request of a workspace on a board
 * with reviewers that has not asked for that request yet. One entry per workspace, with the
 * reviewers of all its boards together, and the boards to mark as asked.
 */
export function reviewerPlan(state, workspaces) {
  const plan = new Map()
  for (const ws of workspaces) {
    const pr = ws.pr
    if (!pr || pr.state !== 'OPEN' || pr.label === 'Draft') continue
    for (const board of state.boards) {
      if (!board.reviewers?.length || !belongsTo(board, ws)) continue
      if (board.reviewersAsked?.[ws.id] === pr.number) continue
      const entry = plan.get(ws.id) ?? { workspaceId: ws.id, number: pr.number, kind: pr.kind, reviewers: [], boardIds: [] }
      for (const name of board.reviewers) if (!entry.reviewers.includes(name)) entry.reviewers.push(name)
      entry.boardIds.push(board.id)
      plan.set(ws.id, entry)
    }
  }
  return [...plan.values()].map((e) => ({ ...e, reviewers: e.reviewers.slice(0, MAX_REVIEWERS) }))
}
