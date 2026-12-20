// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// Watches working agents' terminals and records since when each has printed nothing new.
import { canCheck } from '../review-status.mjs'
import { hashLines, nextSilence } from '../silence.mjs'
import { agentsOf } from './agent-host.mjs'

const READ_LINES = 40

export function installSilence(ctx) {
  const { orca } = ctx

  async function checkOne(ws, now) {
    const agent = (await agentsOf(orca, ws.id)).find((a) => a.state === 'working' && a.terminalId)
    if (!agent) return ctx.silence.delete(ws.id)
    const { lines } = await orca.host.call('terminal.read', { terminalId: agent.terminalId, maxLines: READ_LINES })
    ctx.silence.set(ws.id, nextSilence(ctx.silence.get(ws.id) ?? null, hashLines(lines), now))
  }

  async function checkSilence() {
    const now = Date.now()
    const working = ctx.lastList.filter((ws) => canCheck(ws) && ws.status?.state === 'working')
    const ids = new Set(working.map((ws) => ws.id))
    for (const id of ctx.silence.keys()) if (!ids.has(id)) ctx.silence.delete(id)
    for (const ws of working) {
      try {
        await checkOne(ws, now)
      } catch (e) {
        orca.log(`silence check failed for ${ws.name}: ${e.message}`)
      }
    }
  }

  return { checkSilence }
}
