// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// The factory loop: carries out what ../loop.mjs says is due (ask for a PR, fix red CI, rebase).
import { belongsTo, moveCard } from '../board-state.mjs'
import { addEntry } from '../activity.mjs'
import { readFeedback } from '../feedback.mjs'
import { REBASE_PROMPT, ciFixPrompt, loopActions, markDone } from '../loop.mjs'
import { ASK_FOR_PR_TEXT } from '../review-rules.mjs'
import { canCheck, providerOf } from '../review-status.mjs'

export function installLoop(ctx) {
  const { orca, withState, START_AGENTS } = ctx

  // The workspace's most recently started agent that can be launched again, else the board's default.
  async function agentFor(workspaceId, board) {
    let agents = []
    if (orca.host.has('agents.list') && (orca.api?.minor ?? 0) >= 10) {
      try {
        agents = (await orca.host.call('agents.list', { workspaceId })).agents
      } catch {
        agents = []
      }
    }
    const latest = agents
      .filter((a) => START_AGENTS.has(a.agent))
      .sort((x, y) => (y.stateStartedAt ?? 0) - (x.stateStartedAt ?? 0))[0]
    return latest?.agent ?? (START_AGENTS.has(board.defaultAgent) ? board.defaultAgent : null)
  }

  // Starts the agent with `prompt` and puts the card back in In progress, like Fix it does.
  async function relaunch(ws, agent, prompt, line, kind) {
    await orca.host.call('agent.launch', { workspaceId: ws.id, agent, prompt })
    await withState((state) => {
      addEntry(state, ws.id, line, Date.now(), kind)
      for (const board of state.boards) {
        if (belongsTo(board, ws) && board.columns.some((c) => c.id === 'in-progress')) moveCard(state, board, ws.id, 'in-progress', 'Automatic action')
      }
    })
  }

  async function carryOut(action, ws, board) {
    if (action.kind === 'ask-pr') {
      await orca.host.call('terminal.sendText', { terminalId: action.terminalId, text: ASK_FOR_PR_TEXT, enter: true })
      await withState((s) => addEntry(s, ws.id, 'Asked the agent to open a PR', Date.now(), 'loop-ask-pr'))
      return
    }
    const agent = await agentFor(ws.id, board)
    if (!agent) {
      await withState((s) => addEntry(s, ws.id, 'Automatic fix skipped: no agent to start', Date.now(), 'loop-failed'))
      return
    }
    if (action.kind === 'fix-ci') {
      const provider = await providerOf(ws)
      const feedback = await readFeedback(ws, provider, ws.pr.number)
      if (!feedback?.number) throw new Error('no open pull or merge request to read')
      await relaunch(ws, agent, ciFixPrompt(feedback), `Automatic fix: ${agent} restarted for failing CI`, 'loop-fix')
      return
    }
    await relaunch(ws, agent, REBASE_PROMPT, `Automatic rebase: ${agent} restarted to resolve conflicts`, 'loop-rebase')
  }

  // One pass at a time: two passes would both pick the same action before either marks it.
  let running = false
  async function runLoop(workspaces) {
    if (running) return
    running = true
    try {
      const local = workspaces.filter(canCheck)
      const now = Date.now()
      // Choosing and marking share one write, so no other pass can choose the same action; a
      // failure is then logged in history, never retried in a loop.
      const actions = await withState((s) => {
        const due = loopActions(s, local, ctx.finishes, now)
        for (const action of due) markDone(s, action, now)
        return { due, boards: new Map(s.boards.map((b) => [b.id, { defaultAgent: b.defaultAgent }])) }
      }, false)
      for (const action of actions.due) {
        const ws = local.find((w) => w.id === action.workspaceId)
        try {
          await carryOut(action, ws, actions.boards.get(action.boardId))
        } catch (error) {
          const message = error?.message ?? String(error)
          orca.log(`loop ${action.kind} failed in ${ws.name}: ${message}`)
          await withState((s) => addEntry(s, ws.id, `Automatic ${action.kind} failed: ${message}`, Date.now(), 'loop-failed'))
        }
      }
    } catch (error) {
      orca.log(`loop failed: ${error?.message ?? error}`)
    } finally {
      running = false
    }
  }

  return { runLoop }
}
