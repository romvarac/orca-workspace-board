// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// Agent token use per workspace, read from Orca's agent session history (`history:read`) in the
// background, at most every 10 minutes or sooner after an agent finishes.
import { usageByWorkspace } from '../usage.mjs'

const USAGE_MS = 10 * 60 * 1000
const SESSION_LIMIT = 200

export function installUsage(ctx) {
  const { orca } = ctx
  ctx.usage = new Map() // workspace id -> { tokens, messages, sessions, running }
  let readAt = 0
  let reading = false

  async function refreshUsage() {
    // Orca before host API 1.9 has no session history: the board shows no tokens then.
    if (reading || !orca.host.has('agent.listSessions') || Date.now() - readAt < USAGE_MS) return
    reading = true
    try {
      const { sessions } = await orca.host.call('agent.listSessions', { limit: SESSION_LIMIT })
      ctx.usage = usageByWorkspace(sessions, ctx.lastList)
      readAt = Date.now()
    } catch (error) {
      orca.log(`reading agent sessions failed: ${error?.code ?? ''} ${error?.message ?? error}`)
    } finally {
      reading = false
    }
  }

  // An agent just finished: its tokens changed, so read again on the next refresh.
  const usageIsStale = () => { readAt = 0 }

  return { refreshUsage, usageIsStale }
}
