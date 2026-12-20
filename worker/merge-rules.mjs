// When a pull or merge request may be merged from the board, and the command that merges it.
// Pure, so the panel uses the same rule to decide when to show Merge.

export const MERGE_METHODS = ['squash', 'merge', 'rebase']
const MERGEABLE_LABELS = new Set(['Approved', 'Ready to merge'])

const verdict = (reasons) => ({ ok: reasons.length === 0, reason: reasons[0] ?? '', reasons })

/**
 * Whether a request (as toPr or toMr gives it) may be merged from the board, and every reason it
 * may not. `reason` is the first, for callers that show one. A draft is not also "not approved".
 */
export function mergeEligibility(pr) {
  if (!pr) return verdict(['No pull or merge request for this branch'])
  if (pr.state !== 'OPEN') return verdict([`It is ${pr.label.toLowerCase()}`])
  const reasons = []
  if (pr.label === 'Draft') reasons.push('It is still a draft')
  else if (!MERGEABLE_LABELS.has(pr.label)) reasons.push(`It is not approved yet (${pr.label.toLowerCase()})`)
  if (pr.checks === 'failing') reasons.push('CI is failing')
  if (pr.checks === 'running') reasons.push('CI is still running')
  return verdict(reasons)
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
