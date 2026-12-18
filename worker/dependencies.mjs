// Task dependencies: a task can wait on other cards of its board. Pure; the panel shows what blocks
// a task, and the worker refuses to start it (Start and Autopilot) until those are done.
import { belongsTo, columnFor, doneColumn } from './board-state.mjs'

export const MAX_BLOCKERS = 10

/** Blocker ids from input: strings, no duplicates, never the task itself, capped. */
export function cleanBlockedBy(value, selfId) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const id of value) {
    if (typeof id === 'string' && id && id.length <= 200 && id !== selfId && !out.includes(id)) out.push(id)
  }
  return out.slice(0, MAX_BLOCKERS)
}

/**
 * The blockers of `task` that are not done yet, as `{ id, name }`. A workspace blocker is done when
 * its card sits in the board's Done column, its request was merged, or it was removed and left a
 * Done record. A task blocker is never done while it is still a task. A blocker that no longer
 * exists anywhere no longer blocks.
 */
export function openBlockers(state, task, workspaces) {
  const board = state.boards.find((b) => b.id === task.boardId)
  if (!board || !task.blockedBy?.length) return []
  const done = doneColumn(board)
  const open = []
  for (const id of task.blockedBy) {
    const blockingTask = state.tasks.find((t) => t.id === id)
    if (blockingTask) {
      open.push({ id, name: blockingTask.title })
      continue
    }
    const ws = workspaces.find((w) => w.id === id)
    if (ws) {
      const finished = (belongsTo(board, ws) && columnFor(board, ws) === done) || ws.pr?.state === 'MERGED'
      if (!finished) open.push({ id, name: ws.name })
    }
  }
  return open
}

/** Whether giving `taskId` these blockers would make tasks wait on each other in a circle. */
export function wouldCycle(tasks, taskId, blockedBy) {
  const next = new Map(tasks.map((t) => [t.id, t.blockedBy ?? []]))
  next.set(taskId, blockedBy)
  const seen = new Set()
  const stack = [...blockedBy]
  while (stack.length) {
    const id = stack.pop()
    if (id === taskId) return true
    if (seen.has(id)) continue
    seen.add(id)
    stack.push(...(next.get(id) ?? []))
  }
  return false
}

/** When a task becomes a workspace, tasks that waited on it now wait on the workspace. */
export function handOverBlocker(state, taskId, workspaceId) {
  for (const t of state.tasks) {
    if (t.blockedBy?.includes(taskId)) t.blockedBy = t.blockedBy.map((id) => (id === taskId ? workspaceId : id))
  }
}
