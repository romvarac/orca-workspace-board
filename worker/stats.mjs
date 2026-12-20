// A board's stats from card history: throughput, cycle time, time per column, first-pass yield,
// Autopilot, human touches, automatic actions, red merges and reverts, tokens.
// Pure. History keeps 40 entries a card for 30 days, so these describe recent work.
import { belongsTo, doneColumn } from './board-state.mjs'

const DAY_MS = 86400000
const WEEKS = 8
const RECENT_MS = 30 * DAY_MS
// A person's actions on a card, and the board's own (loop and stations).
const TOUCH_KINDS = new Set(['reply', 'fix', 'merge-click', 'resume', 'rebase-click'])
const LOOP_KINDS = new Set(['loop-ask-pr', 'loop-fix', 'loop-rebase', 'station'])

/** Monday 00:00 local time of the week holding `ms`. */
export function weekStart(ms) {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.getTime()
}

function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const average = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null)

/**
 * Stats for `board`. `workspaces` are the live ones, with `usage` (tokens) when known.
 * Returns plain numbers (milliseconds for durations); the panel formats them.
 */
export function buildStats(state, board, workspaces, now = Date.now()) {
  const done = doneColumn(board)
  const live = workspaces.filter((w) => belongsTo(board, w))
  const records = state.done.filter((d) => d.boardId === board.id)
  const ids = new Set([
    ...live.map((w) => w.id),
    ...records.map((d) => d.workspaceId),
    ...state.tasks.filter((t) => t.boardId === board.id).map((t) => t.id),
    ...board.pinned
  ])
  const onThisBoard = (e) => e.kind !== 'moved' || !e.board || e.board === board.id

  const finished = [] // { id, at, cycle }
  const columnTime = new Map(board.columns.map((c) => [c.id, []]))
  let autopilotStarts = 0
  let autopilotFailures = 0
  let autopilotFinished = 0
  // Cards finished lately, and how many of them never needed Fix it.
  let recentFinished = 0
  let recentClean = 0
  const touchCounts = [] // human touches of each card finished lately
  let loopActions = 0
  let redMerges = 0
  let reverts = 0

  for (const id of ids) {
    const entries = (state.activity[id] ?? []).filter(onThisBoard)
    if (!entries.length && !records.some((r) => r.workspaceId === id)) continue
    const record = records.find((r) => r.workspaceId === id)
    const finishEntry = [...entries].reverse().find((e) => e.kind === 'merged' || (e.kind === 'moved' && e.col === done))
    const finishedAt = finishEntry?.at ?? record?.removedAt ?? null
    const startEntry = entries.find((e) => e.kind === 'started' || e.kind === 'agent-working' || (e.kind === 'moved' && e.col === 'in-progress'))
    const byAutopilot = entries.some((e) => e.kind === 'started' && /^Started by Autopilot/.test(e.text))

    for (const e of entries) {
      if (now - e.at > RECENT_MS) continue
      if (e.kind === 'started' && /^Started by Autopilot/.test(e.text)) autopilotStarts += 1
      if (e.kind === 'autopilot-failed') autopilotFailures += 1
      if (LOOP_KINDS.has(e.kind)) loopActions += 1
      if (e.kind === 'watch' && e.text.startsWith('Default branch red after')) redMerges += 1
      if (e.kind === 'revert-click') reverts += 1
    }

    if (finishedAt) {
      const started = startEntry?.at ?? entries[0]?.at ?? null
      finished.push({ id, at: finishedAt, cycle: started && started < finishedAt ? finishedAt - started : null })
      if (byAutopilot && now - finishedAt <= RECENT_MS) autopilotFinished += 1
      if (now - finishedAt <= RECENT_MS) {
        recentFinished += 1
        if (!entries.some((e) => e.kind === 'fix' || e.kind === 'loop-fix')) recentClean += 1
        touchCounts.push(entries.filter((e) => TOUCH_KINDS.has(e.kind)).length)
      }
    }

    // Time in each column: from one move to the next, and for the last move up to now (or the
    // finish, for cards that are done).
    const moves = entries.filter((e) => e.kind === 'moved' && columnTime.has(e.col))
    moves.forEach((m, i) => {
      const end = moves[i + 1]?.at ?? (m.col === done ? null : finishedAt ?? now)
      if (end && end > m.at) columnTime.get(m.col).push(end - m.at)
    })
  }

  const thisWeek = weekStart(now)
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const start = weekStart(thisWeek - (WEEKS - 1 - i) * 7 * DAY_MS + DAY_MS)
    const end = weekStart(start + 8 * DAY_MS)
    return { start, count: finished.filter((f) => f.at >= start && f.at < end).length }
  })
  const recentCycles = finished.filter((f) => now - f.at <= RECENT_MS && f.cycle !== null).map((f) => f.cycle)

  const tokensOf = (id) => live.find((w) => w.id === id)?.usage?.tokens ?? records.find((r) => r.workspaceId === id)?.tokens ?? 0
  const finishedTokens = finished.map((f) => tokensOf(f.id)).filter((t) => t > 0)
  const totalTokens = live.reduce((s, w) => s + (w.usage?.tokens ?? 0), 0) + records.reduce((s, r) => s + (r.tokens ?? 0), 0)

  return {
    finishedThisWeek: weeks.at(-1).count,
    weeks,
    cycle: { median: median(recentCycles), average: average(recentCycles), count: recentCycles.length },
    columns: board.columns.filter((c) => c.id !== done).map((c) => ({ id: c.id, name: c.name, average: average(columnTime.get(c.id)), count: columnTime.get(c.id).length })),
    firstPass: { clean: recentClean, finished: recentFinished },
    touches: { average: average(touchCounts), finished: touchCounts.length },
    loop: { actions: loopActions },
    merge: { red: redMerges, reverted: reverts },
    autopilot: { starts: autopilotStarts, failures: autopilotFailures, finished: autopilotFinished },
    tokens: { total: totalTokens, perFinished: finishedTokens.length ? Math.round(average(finishedTokens)) : null }
  }
}

/** A duration in words: 45 min, 5 h, 2.5 days. */
export function formatDuration(ms) {
  if (ms === null || ms === undefined) return '–'
  const min = ms / 60000
  if (min < 60) return `${Math.max(1, Math.round(min))} min`
  const hours = min / 60
  if (hours < 48) return `${Math.round(hours)} h`
  return `${(hours / 24).toFixed(1).replace(/\.0$/, '')} days`
}
