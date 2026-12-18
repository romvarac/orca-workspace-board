// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// Agent token use per workspace, read from Orca's agent session history (`history:read`) in the
// background, at most every 10 minutes or sooner after an agent finishes.
import { MAX_SESSION_LINKS, STORE_KEY, normalizeState } from '../board-state.mjs'
import { addEntry } from '../activity.mjs'
import { RESUMABLE } from '../agents.mjs'
import { formatTokens, usageByWorkspace } from '../usage.mjs'

const USAGE_MS = 10 * 60 * 1000
const SESSION_LIMIT = 200
const PICKER_LIMIT = 40

export function installUsage(ctx) {
  const { orca, withState } = ctx
  ctx.usage = new Map() // workspace id -> { tokens, messages, sessions, running }
  let readAt = 0
  let reading = false

  async function refreshUsage() {
    // Orca before host API 1.9 has no session history: the board shows no tokens then.
    if (reading || !orca.host.has('agent.listSessions') || Date.now() - readAt < USAGE_MS) return
    reading = true
    try {
      const { sessions } = await orca.host.call('agent.listSessions', { limit: SESSION_LIMIT })
      const { sessionLinks } = normalizeState(await orca.storage.get(STORE_KEY))
      ctx.usage = usageByWorkspace(sessions, ctx.lastList, sessionLinks)
      readAt = Date.now()
    } catch (error) {
      orca.log(`reading agent sessions failed: ${error?.code ?? ''} ${error?.message ?? error}`)
    } finally {
      reading = false
    }
  }

  // An agent just finished: its tokens changed, so read again on the next refresh.
  const usageIsStale = () => { readAt = 0 }

  // Bringing in outside sessions: agent sessions Orca has in its history but did not tie to a
  // workspace (say, an agent run in a plain terminal) can be linked to a card by hand.
  const sessionsHere = async () => {
    if (!orca.host.has('agent.listSessions')) throw Object.assign(new Error('This Orca has no agent session history'), { code: 'unavailable' })
    return (await orca.host.call('agent.listSessions', { limit: SESSION_LIMIT })).sessions
  }
  const describe = (s, linkedTo) => ({
    sessionId: s.sessionId,
    agent: s.agent,
    title: String(s.title ?? '').slice(0, 200),
    branch: s.branch ?? '',
    updatedAt: s.updatedAt,
    tokens: Number(s.totalTokens) || 0,
    running: !!s.running,
    resumable: RESUMABLE.has(s.agent),
    linkedTo
  })

  // The sessions this card may take: ones linked to it, then unlinked ones with no workspace of
  // their own, those on the card's branch first.
  orca.panels.handle('sessions.list', async ({ workspaceId }) => {
    const ws = ctx.lastList.find((w) => w.id === workspaceId)
    const { sessionLinks } = normalizeState(await orca.storage.get(STORE_KEY))
    const all = await sessionsHere()
    const linked = all.filter((s) => sessionLinks[s.sessionId] === workspaceId).map((s) => describe(s, workspaceId))
    const free = all
      .filter((s) => !s.workspaceId && !sessionLinks[s.sessionId])
      .sort((a, b) => Number(b.branch === ws?.branch) - Number(a.branch === ws?.branch) || b.updatedAt - a.updatedAt)
      .slice(0, PICKER_LIMIT)
      .map((s) => describe(s, null))
    return { linked, free }
  })

  orca.panels.handle('sessions.link', async ({ workspaceId, sessionId, linked }) => {
    if (typeof sessionId !== 'string' || !ctx.lastList.some((w) => w.id === workspaceId)) {
      throw Object.assign(new Error('Unknown workspace or session'), { code: 'invalid_params' })
    }
    const session = (await sessionsHere()).find((s) => s.sessionId === sessionId)
    if (!session) throw Object.assign(new Error('That session is no longer in Orca\'s history'), { code: 'conflict' })
    await withState((state) => {
      if (linked) {
        if (Object.keys(state.sessionLinks).length >= MAX_SESSION_LINKS) delete state.sessionLinks[Object.keys(state.sessionLinks)[0]]
        state.sessionLinks[sessionId] = workspaceId
      } else if (state.sessionLinks[sessionId] === workspaceId) {
        delete state.sessionLinks[sessionId]
      }
      const what = `${session.agent} session "${String(session.title).slice(0, 50)}" (${formatTokens(session.totalTokens)} tokens)`
      addEntry(state, workspaceId, `${linked ? 'Linked' : 'Unlinked'} ${what}`, Date.now(), 'session-link')
    })
    usageIsStale()
    await refreshUsage()
    return { ok: true }
  })

  // Resume a linked session inside the card's workspace: Orca prepares it from its history.
  orca.panels.handle('sessions.resume', async ({ workspaceId, sessionId }) => {
    const { sessionLinks } = normalizeState(await orca.storage.get(STORE_KEY))
    if (sessionLinks[sessionId] !== workspaceId) throw Object.assign(new Error('Link the session to this card first'), { code: 'invalid_params' })
    const session = (await sessionsHere()).find((s) => s.sessionId === sessionId)
    if (!session || !RESUMABLE.has(session.agent)) throw Object.assign(new Error('That session cannot be resumed here'), { code: 'invalid_params' })
    const result = await orca.host.call('agent.resume', { workspaceId, agent: session.agent, sessionId })
    await withState((state) => addEntry(state, workspaceId, `Resumed linked ${session.agent} session "${String(session.title).slice(0, 50)}"`, Date.now(), 'resume'))
    return result
  })

  return { refreshUsage, usageIsStale }
}
