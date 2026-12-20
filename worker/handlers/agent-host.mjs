// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// Agent helpers shared by the drawer, Fix it and the factory loop.
import { belongsTo, moveCard } from '../board-state.mjs'
import { addEntry } from '../activity.mjs'

/** A workspace's agents. `workspaceId` on agents.list arrived in host API 1.10; older Orca shows none. */
export async function agentsOf(orca, workspaceId) {
  if (!orca.host.has('agents.list') || (orca.api?.minor ?? 0) < 10) return []
  try {
    return (await orca.host.call('agents.list', { workspaceId })).agents
  } catch {
    return []
  }
}

/** Starts `agent` with `prompt` in the workspace, writes the history entry and puts the card in In progress. */
export async function relaunch(ctx, ws, agent, prompt, entryText, kind, reason = 'Fix it') {
  await ctx.orca.host.call('agent.launch', { workspaceId: ws.id, agent, prompt })
  await ctx.withState((state) => {
    addEntry(state, ws.id, entryText, Date.now(), kind)
    for (const board of state.boards) {
      if (belongsTo(board, ws) && board.columns.some((c) => c.id === 'in-progress')) moveCard(state, board, ws.id, 'in-progress', reason)
    }
  })
}
