// Merging a pull or merge request from the board, with the person's own gh or glab. Only after
// they confirm in the panel, and only when the request is approved and its CI is not failing.
import { findTool, run, toolError } from './cli.mjs'
import { mergeCommand } from './merge-rules.mjs'

export { MERGE_METHODS, mergeCommand, mergeEligibility } from './merge-rules.mjs'

/** Runs the merge in the workspace's folder. GitHub or GitLab's refusal comes back as the error. */
export async function mergeRequest(ws, provider, number, method) {
  const { tool, args } = mergeCommand(provider, number, method)
  const path = await findTool(tool)
  if (!path) throw toolError(tool, 'missing')
  try {
    await run(path, args, ws.path)
  } catch (error) {
    const said = String(error.stderr || error.message || '').trim().split('\n').filter(Boolean).slice(-2).join(' ')
    throw Object.assign(new Error(`${tool} could not merge: ${said || 'unknown error'}`), { code: 'action_failed' })
  }
}
