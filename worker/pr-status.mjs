// Pull request status from GitHub, read with the `gh` command line tool and the person's own
// `gh` sign-in. Only for workspaces on this machine: gh needs the worktree's folder.
import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'

const GH_TIMEOUT_MS = 20000
const GH_FIELDS = 'number,state,isDraft,reviewDecision,url,statusCheckRollup'
// Orca started from the Dock may not have Homebrew's folder on PATH.
const GH_CANDIDATES = ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh']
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
  return { number: raw.number, state, label, url, checks: state === 'OPEN' ? summarizeChecks(raw.statusCheckRollup) : 'none' }
}

function run(file, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd, timeout: GH_TIMEOUT_MS, maxBuffer: 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr: String(stderr ?? '') }))
      else resolve(String(stdout))
    })
  })
}

let ghPath = null
async function findGh() {
  if (ghPath) return ghPath
  for (const candidate of GH_CANDIDATES) {
    try {
      if (candidate !== 'gh') await access(candidate)
      await run(candidate, ['--version'], undefined)
      ghPath = candidate
      return ghPath
    } catch {}
  }
  return null
}

/**
 * The PR for the branch checked out in `ws.path`, or null when there is none or the repo is not
 * on GitHub. Throws `{ code: 'gh_missing' | 'gh_auth' }` for problems the person should see.
 */
export async function readPr(ws) {
  const gh = await findGh()
  if (!gh) throw Object.assign(new Error('gh is not installed'), { code: 'gh_missing' })
  try {
    return toPr(JSON.parse(await run(gh, ['pr', 'view', '--json', GH_FIELDS], ws.path)))
  } catch (error) {
    const text = `${error.stderr ?? ''} ${error.message ?? ''}`.toLowerCase()
    if (text.includes('no pull requests found') || text.includes('none of the git remotes') || text.includes('not a git repository')) return null
    if (text.includes('gh auth login') || text.includes('authentication')) {
      throw Object.assign(new Error('gh is not signed in'), { code: 'gh_auth' })
    }
    throw error
  }
}
