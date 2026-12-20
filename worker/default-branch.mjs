// The repo's default branch (the prod branch), read with `gh` or `glab` and the person's own
// sign-in. It rarely changes, so it is read once per workspace for the worker's life.
import { findTool, run, toolError } from './cli.mjs'

const cache = new Map()

function toolFailure(tool, error) {
  const text = `${error.stderr ?? ''} ${error.message ?? ''}`.toLowerCase()
  if (tool === 'glab' && (text.includes('401') || text.includes('unauthorized') || text.includes('glab auth login') || text.includes('no token'))) {
    return toolError('glab', 'auth')
  }
  if (tool === 'gh' && (text.includes('gh auth login') || text.includes('authentication'))) return toolError('gh', 'auth')
  return error
}

async function fetchDefaultBranch(ws, provider) {
  const tool = provider === 'gitlab' ? 'glab' : 'gh'
  const path = await findTool(tool)
  if (!path) throw toolError(tool, 'missing')
  try {
    if (provider === 'gitlab') return String(JSON.parse(await run(path, ['api', 'projects/:id'], ws.path)).default_branch ?? '')
    return (await run(path, ['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name'], ws.path)).trim()
  } catch (error) {
    throw toolFailure(tool, error)
  }
}

/**
 * The default branch of the repo in `ws.path`. Throws `toolError(tool, 'missing' | 'auth')` for
 * problems the person should see, and an Error when the repo reports no default branch.
 */
export async function readDefaultBranch(ws, provider) {
  if (cache.has(ws.id)) return cache.get(ws.id)
  const branch = await fetchDefaultBranch(ws, provider)
  if (!branch) throw new Error(`No default branch for ${ws.name}`)
  cache.set(ws.id, branch)
  return branch
}
