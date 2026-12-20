// The factory loop: opt-in rules that ask an agent for a pull request, fix red CI and rebase
// conflicts by themselves. Pure: the worker asks what is due, carries the actions out, and
// records each with markDone.
import { belongsTo, columnFor } from './board-state.mjs'
import { needsPr } from './review-rules.mjs'
import { localDay } from './autopilot.mjs'

/** Automatic CI fixes, and automatic rebases, per request (PR or MR number). */
export const LOOP_FIX_MAX = 2

const BUSY = new Set(['working', 'blocked', 'waiting'])
const CONFLICT_LABELS = new Set(['Conflicts', 'Needs rebase'])

const startsToday = (board, now) => (board.loopDay === localDay(now) ? board.loopCount : 0)

/** True when the card has spent its token budget (0 means no budget). */
export function overBudget(board, ws) {
  return board.cardTokenBudget > 0 && (ws.usage?.tokens ?? 0) >= board.cardTokenBudget
}

const triesFor = (board, ws, kind) => {
  const t = board.loopTries[ws.id]?.[kind]
  return t && ws.pr && t.pr === ws.pr.number ? t.count : 0
}

/** True when automatic fixes or rebases for the card's current request reached LOOP_FIX_MAX. */
export function gaveUp(board, ws) {
  return triesFor(board, ws, 'fix-ci') >= LOOP_FIX_MAX || triesFor(board, ws, 'rebase') >= LOOP_FIX_MAX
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
    // A new request starts the count again.
    for (const kind of Object.keys(tries)) if (tries[kind].pr !== ws.pr.number) delete tries[kind]
    if (Object.keys(tries).length === 0) delete board.loopTries[ws.id]
  }
}

function dueKind(board, ws, finish, column) {
  const open = ws.pr?.state === 'OPEN'
  const seen = board.loopSeen[ws.id] ?? {}
  const pick = (kind, key) => (seen[kind] === key ? null : { kind, key })
  if (board.loop.askPr && needsPr(ws, column) && finish?.outcome === 'success' && finish.terminalId &&
      !(board.stationTerminals[ws.id] ?? []).includes(finish.terminalId)) {
    const due = pick('ask-pr', String(finish.at))
    if (due) return { ...due, terminalId: finish.terminalId }
  }
  if (board.loop.fixCi && open && ws.pr.checks === 'failing' && triesFor(board, ws, 'fix-ci') < LOOP_FIX_MAX) {
    const due = pick('fix-ci', String(ws.pr.number))
    if (due) return { ...due, terminalId: finish?.terminalId ?? null }
  }
  if (board.loop.rebase && open && CONFLICT_LABELS.has(ws.pr.label) && triesFor(board, ws, 'rebase') < LOOP_FIX_MAX) {
    const due = pick('rebase', String(ws.pr.number))
    if (due) return { ...due, terminalId: finish?.terminalId ?? null }
  }
  return null
}

/**
 * What the loop should do now: at most one action per workspace, and no more per board than its
 * daily cap leaves. `workspaces` are panel-shaped, `finishes` maps workspace id to the main
 * agent's last finished turn. Like the `apply*` rules it also updates board memory (the reset
 * rule: seen keys and tries of finished episodes), so call it inside `withState`.
 */
export function loopActions(state, workspaces, finishes, now) {
  const actions = []
  const used = new Map(state.boards.map((b) => [b.id, startsToday(b, now)]))
  for (const ws of workspaces) {
    for (const board of state.boards) {
      if (!belongsTo(board, ws)) continue
      resetMemory(board, ws)
      if (board.automationPaused || BUSY.has(ws.status?.state) || overBudget(board, ws)) continue
      if (used.get(board.id) >= board.loopCap) continue
      const due = dueKind(board, ws, finishes.get(ws.id), columnFor(board, ws))
      if (!due) continue
      used.set(board.id, used.get(board.id) + 1)
      actions.push({ kind: due.kind, workspaceId: ws.id, boardId: board.id, key: due.key, terminalId: due.terminalId })
      break
    }
  }
  return actions
}

/** Records a carried-out action: the key as seen, one more try for fixes and rebases, one for today. */
export function markDone(state, action, now) {
  const board = state.boards.find((b) => b.id === action.boardId)
  if (!board) return
  const id = action.workspaceId
  board.loopSeen[id] = { ...board.loopSeen[id], [action.kind]: action.key }
  if (action.kind !== 'ask-pr') {
    const pr = Number(action.key)
    const prior = board.loopTries[id]?.[action.kind]
    board.loopTries[id] = { ...board.loopTries[id], [action.kind]: { pr, count: prior?.pr === pr ? prior.count + 1 : 1 } }
  }
  board.loopCount = startsToday(board, now) + 1
  board.loopDay = localDay(now)
}
