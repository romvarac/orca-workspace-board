// Picks GitHub or GitLab for a workspace from its `origin` address, then reads its pull or merge
// request. A repo counts as GitLab only when `glab` is signed in to its host, so the plugin never
// talks to a server the person did not sign in to, even when a cloned repo points somewhere odd.
import { findTool, run, toolError } from './cli.mjs'
import { canCheck, readPr } from './pr-status.mjs'
import { readMr } from './mr-status.mjs'

export { canCheck }

/** `github` for github.com remotes, `other` for any other host, `none` without an origin. */
export function providerForRemote(url) {
  const text = String(url ?? '').trim().toLowerCase()
  if (!text) return 'none'
  return /(^|[@/.])github\.com[:/]/.test(text) ? 'github' : 'other'
}

/** The host name of a git remote: `git@host:path`, `ssh://git@host:22/path` or `https://host/path`. */
export function hostFromRemote(url) {
  const text = String(url ?? '').trim()
  const scp = /^[^@/\s]+@([^:/\s]+):/.exec(text)
  if (scp) return scp[1].toLowerCase()
  try {
    return new URL(text).hostname.toLowerCase() || null
  } catch {
    return null
  }
}

// The host never changes for a workspace, so remember it; sign-in is checked on every poll, so
// signing in to glab takes effect without restarting anything.
const remotes = new Map() // workspace id -> { provider, host }

async function remoteFor(ws) {
  if (remotes.has(ws.id)) return remotes.get(ws.id)
  const git = await findTool('git')
  if (!git) return { provider: 'none', host: null }
  let url
  try {
    url = await run(git, ['-C', ws.path, 'remote', 'get-url', 'origin'], undefined)
  } catch (error) {
    // "No such remote" is a real answer: this repo has no origin. Anything else (the folder is not
    // ready yet, git failed once) is not, so ask again next time instead of remembering "none".
    if (!/no such remote/i.test(`${error.stderr ?? ''}`)) {
      console.error(`git remote get-url failed in ${ws.path}: ${String(error.stderr || error.message).trim()}`)
      return { provider: 'none', host: null }
    }
    url = ''
  }
  const provider = providerForRemote(url)
  const remote = { provider, host: provider === 'other' ? hostFromRemote(url) : null }
  remotes.set(ws.id, remote)
  return remote
}

/** Whether glab holds a sign-in for this host. Checks glab's own config; no request for unknown hosts. */
async function glabSignedIn(glab, host) {
  try {
    await run(glab, ['auth', 'status', '--hostname', host], undefined)
    return true
  } catch {
    return false
  }
}

/** The workspace's pull or merge request, or null. Tool problems throw, as readPr and readMr do. */
export async function readReview(ws) {
  const { provider, host } = await remoteFor(ws)
  if (provider === 'github') return readPr(ws)
  if (provider !== 'other' || !host) return null
  const glab = await findTool('glab')
  if (!glab) throw toolError('glab', 'missing')
  if (!(await glabSignedIn(glab, host))) throw toolError('glab', 'auth')
  return readMr(ws)
}

/** `github`, `gitlab` (only for a host glab is signed in to), or null. */
export async function providerOf(ws) {
  const { provider, host } = await remoteFor(ws)
  if (provider === 'github') return 'github'
  if (provider !== 'other' || !host) return null
  const glab = await findTool('glab')
  return glab && (await glabSignedIn(glab, host)) ? 'gitlab' : null
}

/** Which tool a workspace needs, once known; used to skip it when that tool is unavailable. */
export function knownTool(ws) {
  const provider = remotes.get(ws.id)?.provider
  return provider === 'github' ? 'gh' : provider === 'other' ? 'glab' : null
}
