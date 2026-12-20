// The factory loop: opt-in rules that ask an agent for a pull request, fix red CI and rebase
// conflicts by themselves. Pure: the worker asks what is due, carries the actions out, and
// records each with markDone.
import { belongsTo, columnFor } from './board-state.mjs'
import { needsPr } from './review-rules.mjs'
import { localDay } from './autopilot.mjs'
import { buildFixPrompt } from './fix-prompt.mjs'

/** Automatic CI fixes and automatic rebases per request (PR or MR number), and PR requests while there is none. */
export const LOOP_FIX_MAX = 2

/** What an agent is told to do about merge conflicts; the request into the default branch only. */
export const REBASE_PROMPT = "Update this branch from the repository's default branch, resolve every conflict, run the project's checks, and push. If a conflict needs a decision you cannot make from the code, stop and say so."

/** The automatic CI fix prompt: failing check names and links only, never a person's comment. */
export const ciFixPrompt = (feedback) => buildFixPrompt({ ...feedback, comments: [] }, new Set())

export const BUSY = new Set(['working', 'blocked', 'waiting', 'permission'])
export const CONFLICT_LABELS = new Set(['Conflicts', 'Needs rebase'])

export const startsToday = (board, now) => (board.loopDay === localDay(now) ? board.loopCount : 0)

/** True when the card has spent its token budget (0 means no budget). */
export function overBudget(board, ws) {
  return board.cardTokenBudget > 0 && (ws.usage?.tokens ?? 0) >= board.cardTokenBudget
}

// Fixes and rebases count per request number; PR requests count under `pr: null`, while there is none.
const triesFor = (board, ws, kind) => {
  const t = board.loopTries[ws.id]?.[kind]
  return t && t.pr === (ws.pr?.number ?? null) ? t.count : 0
}

/** True when automatic `kind` ('ask-pr', 'fix-ci' or 'rebase') for the card's current request reached LOOP_FIX_MAX. */
export function gaveUp(board, ws, kind) {
  return triesFor(board, ws, kind) >= LOOP_FIX_MAX
}

/** Forgets what a finished episode left behind, so the next red build or conflict counts as new. */
function resetMemory(board, ws) {
  const seen = board.loopSeen[ws.id]
  if (seen) {
    if (ws.pr?.checks !== 'failing') delete seen['fix-ci']
    if (!CONFLICT_LABELS.has(ws.pr?.label)) delete seen.rebase
    if (Object.keys(seen).length === 0) delete board.loopSeen[ws.id]
  }
  const tries = board.loopTries[ws.id]
  if (tries && ws.pr) {
    // A new request starts the count again; any request ends the PR requests' count.
    for (const kind of Object.keys(tries)) if (tries[kind].pr !== ws.pr.number) delete tries[kind]
    if (Object.keys(tries).length === 0) delete board.loopTries[ws.id]
  }
}

/** What is due for one kind on its owning board, or null. `stationTerminals`: of every board holding it. */
function dueFor(kind, board, ws, finish, column, stationTerminals) {
  const open = ws.pr?.state === 'OPEN'
  const seen = board.loopSeen[ws.id] ?? {}
  const found = (key, extra) => (seen[kind] === key ? null : { kind, key, pr: null, terminalId: finish?.terminalId ?? null, ...extra })
  if (triesFor(board, ws, kind) >= LOOP_FIX_MAX) return null
  if (kind === 'ask-pr') {
    if (!needsPr(ws, column) || finish?.outcome !== 'success' || !finish.terminalId || stationTerminals.includes(finish.terminalId)) return null
    // The PR status must be read after the turn ended: the agent may have just opened one.
    if (!(ws.prReadAt > finish.at)) return null
    return found(String(finish.at))
  }
  if (!open) return null
  if (kind === 'fix-ci' && ws.pr.checks !== 'failing') return null
  if (kind === 'rebase' && !CONFLICT_LABELS.has(ws.pr.label)) return null
  return found(String(ws.pr.number), { pr: ws.pr.number })
}

const LOOP_SETTING = { 'ask-pr': 'askPr', 'fix-ci': 'fixCi', rebase: 'rebase' }

/**
 * What the loop should do now: at most one action per workspace, and no more per board than its
 * daily cap leaves. `workspaces` are panel-shaped (`prReadAt`: when the PR status was last read),
 * `finishes` maps workspace id to the main agent's last finished turn (`at` on the same local
 * clock). Each kind belongs to the first board that holds the workspace and
 * has it on; if that board is paused, capped or has nothing due, the kind does not run, so other
 * boards cannot repeat or bypass it. Like the `apply*` rules it also updates board memory (the
 * reset rule: seen keys and tries of finished episodes), so call it inside `withState`.
 */
export function loopActions(state, workspaces, finishes, now) {
  const actions = []
  const used = new Map(state.boards.map((b) => [b.id, startsToday(b, now)]))
  for (const ws of workspaces) {
    const holders = state.boards.filter((b) => belongsTo(b, ws))
    for (const board of holders) resetMemory(board, ws)
    const stationTerminals = holders.flatMap((b) => b.stationTerminals[ws.id] ?? [])
    for (const kind of Object.keys(LOOP_SETTING)) {
      const board = holders.find((b) => b.loop[LOOP_SETTING[kind]])
      if (!board || board.automationPaused || BUSY.has(ws.status?.state) || overBudget(board, ws)) continue
      if (used.get(board.id) >= board.loopCap) continue
      const due = dueFor(kind, board, ws, finishes.get(ws.id), columnFor(board, ws), stationTerminals)
      if (!due) continue
      used.set(board.id, used.get(board.id) + 1)
      actions.push({ ...due, workspaceId: ws.id, boardId: board.id })
      break
    }
  }
  return actions
}

/** Records a carried-out action: the key as seen, one more try for its kind, one for today. */
export function markDone(state, action, now) {
  const board = state.boards.find((b) => b.id === action.boardId)
  if (!board) return
  const id = action.workspaceId
  board.loopSeen[id] = { ...board.loopSeen[id], [action.kind]: action.key }
  if (action.pr != null || action.kind === 'ask-pr') {
    const pr = action.pr
    const prior = board.loopTries[id]?.[action.kind]
    board.loopTries[id] = { ...board.loopTries[id], [action.kind]: { pr, count: prior?.pr === pr ? prior.count + 1 : 1 } }
  }
  board.loopCount = startsToday(board, now) + 1
  board.loopDay = localDay(now)
}
