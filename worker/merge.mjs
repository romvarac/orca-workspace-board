// Merging a pull or merge request from the board, with the person's own gh or glab. Only after
// they confirm in the panel, and only when the request is approved and its CI is not failing.
import { findTool, run, toolError } from './cli.mjs'
import { mergeCommand } from './merge-rules.mjs'

export { MERGE_METHODS, mergeCommand, mergeEligibility } from './merge-rules.mjs'

/** Runs a gh or glab command in the workspace's folder; GitHub or GitLab's refusal is the error. */
export async function runRequestCommand({ tool, args }, ws, what) {
  const path = await findTool(tool)
  if (!path) throw toolError(tool, 'missing')
  try {
    await run(path, args, ws.path)
  } catch (error) {
    const said = String(error.stderr || error.message || '').trim().split('\n').filter(Boolean).slice(-2).join(' ')
    throw Object.assign(new Error(`${tool} could not ${what}: ${said || 'unknown error'}`), { code: 'action_failed' })
  }
}

/** Merges request `number` in the workspace's folder. */
export function mergeRequest(ws, provider, number, method) {
  return runRequestCommand(mergeCommand(provider, number, method), ws, 'merge')
}
