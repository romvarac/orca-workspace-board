// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// The card drawer: a workspace's agents, its terminals' latest output, Resume, and Reply.
import { normalizeState, STORE_KEY } from '../board-state.mjs'
import { addEntry } from '../activity.mjs'

export function installDrawer(ctx) {
  const { orca, withState } = ctx

  // Card drawer: a workspace's agents, its terminals' latest output, and its history.
  const OUTPUT_LINES = 80
  const RESUMABLE = new Set(['claude', 'codebuddy', 'codex', 'qoder', 'qoder-cn', 'qwen-code', 'gemini', 'antigravity', 'opencode', 'opencode2', 'pi', 'mimo-code', 'droid', 'grok', 'devin', 'omp', 'prime-agent', 'copilot', 'cursor', 'kimi', 'muse', 'zcode', 'dsh', 'jcode', 'kiro', 'hermes'])
  // Agents that wait for a person first, then working ones: the terminal the drawer shows first.
  const AGENT_ORDER = { blocked: 0, waiting: 1, working: 2, done: 3 }

  const terminalsOf = async (workspaceId) => (await orca.host.call('terminal.list', { workspaceId })).terminals
  async function agentsOf(workspaceId) {
    // `workspaceId` on agents.list arrived in host API 1.10; older Orca shows no agent list.
    if (!orca.host.has('agents.list') || (orca.api?.minor ?? 0) < 10) return []
    try {
      return (await orca.host.call('agents.list', { workspaceId })).agents
    } catch {
      return []
    }
  }
  async function terminalOf(workspaceId, terminalId) {
    const terminals = await terminalsOf(workspaceId)
    if (!terminals.some((t) => t.id === terminalId)) {
      throw Object.assign(new Error('That terminal is not in this workspace'), { code: 'invalid_params' })
    }
    return terminalId
  }
  const readOutput = async (terminalId) => (await orca.host.call('terminal.read', { terminalId, maxLines: OUTPUT_LINES })).lines

  orca.panels.handle('card.details', async ({ workspaceId }) => {
    const [terminals, agents] = await Promise.all([terminalsOf(workspaceId), agentsOf(workspaceId)])
    const ordered = [...agents].filter((a) => a.terminalId).sort((x, y) => (AGENT_ORDER[x.state] ?? 9) - (AGENT_ORDER[y.state] ?? 9))
    const terminalId = ordered[0]?.terminalId ?? terminals[0]?.id ?? null
    const output = terminalId ? await readOutput(terminalId).catch(() => []) : []
    const state = normalizeState(await orca.storage.get(STORE_KEY))
    return {
      terminals,
      agents: agents.map((a) => ({ terminalId: a.terminalId, title: a.title, agent: a.agent, state: a.state, since: a.stateStartedAt, resumable: !!a.sessionId && RESUMABLE.has(a.agent) && a.state === 'done', sessionId: a.sessionId ?? null })),
      terminalId,
      output,
      entries: [...(state.activity[workspaceId] ?? [])].reverse()
    }
  })

  orca.panels.handle('card.output', async ({ workspaceId, terminalId }) => ({ output: await readOutput(await terminalOf(workspaceId, terminalId)) }))

  orca.panels.handle('card.resume', async ({ workspaceId, sessionId }) => {
    const agent = (await agentsOf(workspaceId)).find((a) => a.sessionId === sessionId)
    if (!agent || !RESUMABLE.has(agent.agent)) throw Object.assign(new Error('That agent session cannot be resumed here'), { code: 'invalid_params' })
    const result = await orca.host.call('agent.resume', { workspaceId, agent: agent.agent, sessionId })
    await withState((state) => addEntry(state, workspaceId, `Resumed ${agent.agent}${agent.title ? `: ${agent.title}` : ''}`, Date.now(), 'resume'))
    return result
  })

  // Reply from the board: types what the person wrote into one of this workspace's terminals, as
  // if they typed it there. Only from a Send click in the panel; never on its own.
  const REPLY_MAX = 2000
  orca.panels.handle('card.reply', async ({ workspaceId, terminalId, text, enter }) => {
    const id = await terminalOf(workspaceId, terminalId)
    // One line: control characters (Escape sequences, a stray Enter) are dropped, not sent.
    const line = String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, REPLY_MAX)
    const pressEnter = enter !== false
    if (!line && !pressEnter) throw Object.assign(new Error('Nothing to send'), { code: 'invalid_params' })
    const { accepted } = await orca.host.call('terminal.sendText', { terminalId: id, text: line, enter: pressEnter })
    if (!accepted) throw Object.assign(new Error('The terminal did not take the text'), { code: 'action_failed' })
    const shown = line ? `"${line.length > 60 ? `${line.slice(0, 60)}…` : line}"` : 'Enter'
    await withState((state) => addEntry(state, workspaceId, `You replied: ${shown}`, Date.now(), 'reply'))
    return { ok: true }
  })
}
