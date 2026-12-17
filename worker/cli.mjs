// Runs command line tools (git, gh, glab) without a shell, and finds them when Orca was started
// from the Dock without Homebrew's folder on PATH.
import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'

const RUN_TIMEOUT_MS = 20000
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
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GLAB_NO_PROMPT: '1', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0' }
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
