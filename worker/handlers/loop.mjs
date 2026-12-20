// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// The factory loop: carries out what ../loop.mjs says is due (ask for a PR, fix red CI, rebase).
import { addEntry } from '../activity.mjs'
import { readFeedback } from '../feedback.mjs'
import { REBASE_PROMPT, ciFixPrompt, loopActions, markDone } from '../loop.mjs'
import { ASK_FOR_PR_TEXT } from '../review-rules.mjs'
import { canCheck, providerOf } from '../review-status.mjs'
import { agentsOf, relaunch } from './agent-host.mjs'

export function installLoop(ctx) {
  const { orca, withState, START_AGENTS } = ctx

  const WORDS = { 'ask-pr': 'Ask for PR', 'fix-ci': 'CI fix', rebase: 'rebase' }
  const STOP = new Set(['working', 'blocked', 'waiting', 'permission'])
  const skip = (ws, text) => withState((s) => addEntry(s, ws.id, text, Date.now(), 'loop-failed'))

  // The workspace's most recently started agent that can be launched again, else the board's default.
  function agentFor(agents, board) {
    const latest = agents
      .filter((a) => START_AGENTS.has(a.agent))
      .sort((x, y) => (y.stateStartedAt ?? 0) - (x.stateStartedAt ?? 0))[0]
    return latest?.agent ?? (START_AGENTS.has(board.defaultAgent) ? board.defaultAgent : null)
  }

  // Looks again right before acting: the list this action was chosen from may be seconds old.
  async function carryOut(action, ws, board) {
    const agents = await agentsOf(orca, ws.id)
    if (agents.some((a) => STOP.has(a.state))) return skip(ws, `Automatic ${WORDS[action.kind]} skipped: an agent is busy`)
    if (action.kind === 'ask-pr') {
      // Text typed into a terminal with no agent on it would run as a shell command.
      const { terminals } = await orca.host.call('terminal.list', { workspaceId: ws.id })
      const finished = agents.some((a) => a.terminalId === action.terminalId && a.state === 'done')
      if (!action.terminalId || !finished || !terminals.some((t) => t.id === action.terminalId)) {
        return skip(ws, "Automatic Ask for PR skipped: the agent's terminal is gone")
      }
      await orca.host.call('terminal.sendText', { terminalId: action.terminalId, text: ASK_FOR_PR_TEXT, enter: true })
      await withState((s) => addEntry(s, ws.id, 'Asked the agent to open a PR', Date.now(), 'loop-ask-pr'))
      return
    }
    const agent = agentFor(agents, board)
    if (!agent) return skip(ws, 'Automatic fix skipped: no agent to start')
    if (action.kind === 'fix-ci') {
      const provider = await providerOf(ws)
      const feedback = await readFeedback(ws, provider, ws.pr.number)
      if (!feedback?.number) throw new Error('no open pull or merge request to read')
      await relaunch(ctx, ws, agent, ciFixPrompt(feedback), `Automatic fix: ${agent} restarted for failing CI`, 'loop-fix', 'Automatic action')
      return
    }
    await relaunch(ctx, ws, agent, REBASE_PROMPT, `Automatic rebase: ${agent} restarted to resolve conflicts`, 'loop-rebase', 'Automatic action')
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
          await skip(ws, `Automatic ${WORDS[action.kind]} failed: ${message}`)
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
