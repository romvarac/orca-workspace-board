// Runs command line tools (git, gh, glab) without a shell, and finds them when Orca was started
// from the Dock without Homebrew's folder on PATH.
import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'

const RUN_TIMEOUT_MS = 20000
// Tokens glab would send to whatever host a repo points at. Without them glab uses only the
// sign-in stored for that host by `glab auth login`.
const GLAB_TOKEN_VARS = ['GITLAB_TOKEN', 'GITLAB_ACCESS_TOKEN', 'OAUTH_TOKEN', 'CI_JOB_TOKEN']

function childEnv(file) {
  const env = { ...process.env, GH_PROMPT_DISABLED: '1', GLAB_NO_PROMPT: '1', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0' }
  if (/(^|\/)glab$/.test(file)) for (const name of GLAB_TOKEN_VARS) delete env[name]
  return env
}
const FOLDERS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']

export function run(file, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        cwd,
        timeout: RUN_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
        // Never stop to ask a question: there is nobody at this terminal.
        env: childEnv(file)
      },
      (error, stdout, stderr) => {
        if (error) reject(Object.assign(error, { stderr: String(stderr ?? '') }))
        else resolve(String(stdout))
      }
    )
  })
}

const found = new Map()

/** The path of a tool, or null when it is not installed. Remembered once found. */
export async function findTool(name) {
  if (found.has(name)) return found.get(name)
  for (const candidate of [name, ...FOLDERS.map((f) => `${f}/${name}`)]) {
    try {
      if (candidate !== name) await access(candidate)
      await run(candidate, ['--version'], undefined)
      found.set(name, candidate)
      return candidate
    } catch {}
  }
  return null
}

/** An error the person should see on the board, such as a missing tool or a sign-in needed. */
export function toolError(tool, kind) {
  const message = kind === 'missing' ? `${tool} is not installed` : `${tool} is not signed in`
  return Object.assign(new Error(message), { code: `${tool}_${kind}`, tool })
}

/** Turns the sign-in failures of gh and glab into `toolError(tool, 'auth')`; other errors pass through. */
export function toolFailure(tool, error) {
  const text = `${error.stderr ?? ''} ${error.message ?? ''}`.toLowerCase()
  if (tool === 'glab' && (text.includes('401') || text.includes('unauthorized') || text.includes('glab auth login') || text.includes('no token'))) {
    return toolError('glab', 'auth')
  }
  if (tool === 'gh' && (text.includes('gh auth login') || text.includes('authentication'))) return toolError('gh', 'auth')
  return error
}
