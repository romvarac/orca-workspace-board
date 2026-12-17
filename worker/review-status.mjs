// Picks GitHub or GitLab for a workspace from its `origin` address, then reads its pull or merge
// request. The answer per workspace is remembered, since a repo's host does not change.
import { findTool, run } from './cli.mjs'
import { canCheck, readPr } from './pr-status.mjs'
import { readMr } from './mr-status.mjs'

export { canCheck }

/** `github` for github.com remotes, `gitlab` for any other host, `none` without an origin. */
export function providerForRemote(url) {
  const text = String(url ?? '').trim().toLowerCase()
  if (!text) return 'none'
  return /(^|[@/.])github\.com[:/]/.test(text) ? 'github' : 'gitlab'
}

const providers = new Map() // workspace id -> provider

async function providerFor(ws) {
  if (providers.has(ws.id)) return providers.get(ws.id)
  const git = await findTool('git')
  let provider = 'none'
  if (git) {
    try {
      provider = providerForRemote(await run(git, ['-C', ws.path, 'remote', 'get-url', 'origin'], undefined))
    } catch {}
  }
  providers.set(ws.id, provider)
  return provider
}

/** The workspace's pull or merge request, or null. Tool problems throw, as readPr and readMr do. */
export async function readReview(ws) {
  const provider = await providerFor(ws)
  if (provider === 'github') return readPr(ws)
  if (provider === 'gitlab') return readMr(ws)
  return null
}

/** Which tool a workspace needs, once known; used to skip it when that tool is unavailable. */
export function knownTool(ws) {
  const provider = providers.get(ws.id)
  return provider === 'github' ? 'gh' : provider === 'gitlab' ? 'glab' : null
}
