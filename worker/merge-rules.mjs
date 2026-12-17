// When a pull or merge request may be merged from the board, and the command that merges it.
// Pure, so the panel uses the same rule to decide when to show Merge.

export const MERGE_METHODS = ['squash', 'merge', 'rebase']
const MERGEABLE_LABELS = new Set(['Approved', 'Ready to merge'])

/** Whether a request (as toPr or toMr gives it) may be merged from the board, and if not why. */
export function mergeEligibility(pr) {
  if (!pr) return { ok: false, reason: 'No pull or merge request for this branch' }
  if (pr.state !== 'OPEN') return { ok: false, reason: `It is ${pr.label.toLowerCase()}` }
  if (pr.label === 'Draft') return { ok: false, reason: 'It is still a draft' }
  if (!MERGEABLE_LABELS.has(pr.label)) return { ok: false, reason: `It is not approved yet (${pr.label.toLowerCase()})` }
  if (pr.checks === 'failing') return { ok: false, reason: 'CI is failing' }
  if (pr.checks === 'running') return { ok: false, reason: 'CI is still running' }
  return { ok: true, reason: '' }
}

/** The command that merges request `number`: no prompts, the method given, no branch deleted. */
export function mergeCommand(provider, number, method) {
  if (!Number.isInteger(number) || number <= 0) throw Object.assign(new Error('Bad request number'), { code: 'invalid_params' })
  if (!MERGE_METHODS.includes(method)) throw Object.assign(new Error('Unknown merge method'), { code: 'invalid_params' })
  if (provider === 'github') return { tool: 'gh', args: ['pr', 'merge', String(number), `--${method}`] }
  if (provider === 'gitlab') {
    const flag = method === 'squash' ? ['--squash'] : method === 'rebase' ? ['--rebase'] : []
    return { tool: 'glab', args: ['mr', 'merge', String(number), '--yes', ...flag] }
  }
  throw Object.assign(new Error('No signed-in GitHub or GitLab for this repo'), { code: 'invalid_params' })
}
