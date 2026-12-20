// Autopilot: when a board's In progress column has room, start its next ready task. Pure: the
// worker asks what to do, starts at most one task per check, and records the result.
import { belongsTo, columnFor } from './board-state.mjs'
import { readiness } from './task-details.mjs'
import { byDueThenPriority } from './card-meta.mjs'
import { openBlockers } from './dependencies.mjs'
import { featureOf } from './features.mjs'

/** A failed start is not retried for this long, so one broken task cannot loop. */
export const RETRY_AFTER_MS = 60 * 60 * 1000

/** Today's date on this machine, as YYYY-MM-DD: the daily cap resets at local midnight. */
export function localDay(now = Date.now()) {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const startsToday = (board, now) => (board.autopilotDay === localDay(now) ? board.autopilotCount : 0)

/**
 * Next task: earliest due date first (none last), then highest priority, then oldest.
 * Where a board's Autopilot stands: `off`, `paused` (a start just failed), `blocked` (a setting is
 * missing, or the workspace list is incomplete), `gated` (too much waits in In review), `full` (In progress
 * is at its limit), `capped` (daily cap used), `idle` (no ready task), or `start` with the task
 * to start. `reason` is a short line for the board's badge.
 */
export function autopilotStatus(state, board, workspaces, now = Date.now(), truncated = false) {
  const base = { today: startsToday(board, now), cap: board.autopilotCap }
  if (!board.autopilot) return { ...base, state: 'off', reason: 'Autopilot off' }
  if (board.automationPaused) return { ...base, state: 'paused', reason: 'All automation is paused' }
  if (board.autopilotPauseUntil > now) {
    const until = new Date(board.autopilotPauseUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    return { ...base, state: 'paused', reason: `Autopilot paused until ${until} after a failed start (save the board to retry now)` }
  }
  if (truncated) return { ...base, state: 'blocked', reason: "Autopilot paused: Orca's workspace list is incomplete" }
  if (!board.defaultProjectId || !board.defaultAgent) {
    return { ...base, state: 'blocked', reason: 'Autopilot needs a default project and agent' }
  }
  const progress = board.columns.find((c) => c.id === 'in-progress')
  if (!progress?.limit) return { ...base, state: 'blocked', reason: 'Autopilot needs a limit on In progress' }
  const first = board.columns[0].id
  const taskCol = (t) => (board.columns.some((c) => c.id === t.col) ? t.col : first)
  const tasks = state.tasks.filter((t) => t.boardId === board.id)
  const countIn = (col) =>
    workspaces.filter((w) => belongsTo(board, w) && columnFor(board, w) === col).length +
    tasks.filter((t) => taskCol(t) === col).length
  if (board.reviewGate > 0 && board.columns.some((c) => c.id === 'in-review')) {
    const waiting = countIn('in-review')
    if (waiting >= board.reviewGate) {
      return { ...base, state: 'gated', reason: `Autopilot waiting for review: ${waiting} cards in In review (gate ${board.reviewGate})` }
    }
  }
  const busy = countIn('in-progress')
  if (busy >= progress.limit) return { ...base, state: 'full', reason: `Autopilot waiting: In progress is full (${busy}/${progress.limit})` }
  if (base.today >= base.cap) return { ...base, state: 'capped', reason: `Autopilot paused: ${base.cap} starts today` }
  const next = tasks
    .filter((t) => taskCol(t) === first)
    .filter((t) => !(t.autopilotSkipUntil > now))
    // A feature's repo needs its own project and the shared contract: Start all starts it.
    .filter((t) => !featureOf(state, t.id))
    .filter((t) => !board.requireReady || readiness(t).ready)
    .filter((t) => openBlockers(state, t, workspaces).length === 0)
    .sort(byDueThenPriority)[0]
  if (!next) return { ...base, state: 'idle', reason: 'Autopilot on: no ready, unblocked task in the first column' }
  return { ...base, state: 'start', reason: `Autopilot starting ${next.title}`, taskId: next.id }
}

/** Counts a start against the board's daily cap. */
export function countStart(board, now = Date.now()) {
  const day = localDay(now)
  if (board.autopilotDay !== day) {
    board.autopilotDay = day
    board.autopilotCount = 0
  }
  board.autopilotCount += 1
}
