// Agent token use per workspace, from Orca's agent session history. Pure.

/** Whether a session's workspace id names this workspace (the list id, or the raw id inside it). */
function sameWorkspace(sessionWorkspaceId, ws) {
  if (!sessionWorkspaceId) return false
  return ws.id === sessionWorkspaceId || ws.id.endsWith(`:${sessionWorkspaceId}`)
}

/**
 * Adds up sessions per workspace: `{ tokens, messages, sessions, running }`. A session counts for
 * the workspace it was linked to by hand (`links`: sessionId -> workspace id), else the workspace
 * Orca recorded for it. Sessions with neither are left out rather than guessed by branch.
 */
export function usageByWorkspace(sessions, workspaces, links = {}) {
  const usage = new Map()
  for (const s of sessions ?? []) {
    const linked = links[s.sessionId]
    const ws = linked ? workspaces.find((w) => w.id === linked) : workspaces.find((w) => sameWorkspace(s.workspaceId, w))
    if (!ws) continue
    const u = usage.get(ws.id) ?? { tokens: 0, messages: 0, sessions: 0, running: 0 }
    u.tokens += Number(s.totalTokens) || 0
    u.messages += Number(s.messageCount) || 0
    u.sessions += 1
    if (s.running) u.running += 1
    usage.set(ws.id, u)
  }
  return usage
}

/** A short token count: 950, 12.3k, 4.1M. */
export function formatTokens(n) {
  const v = Number(n) || 0
  if (v < 1000) return String(v)
  // Up to 999.4k reads in thousands; from there, 999,999 would round to "1000k", so use millions.
  if (v < 999500) return `${(v / 1000).toFixed(v < 1e4 ? 1 : 0).replace(/\.0$/, '')}k`
  return `${(v / 1e6).toFixed(v < 1e7 ? 1 : 0).replace(/\.0$/, '')}M`
}
