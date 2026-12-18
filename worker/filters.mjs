// Task labels and the board's quick filters. Pure, shared by the panel and the tests.
import { columnFor } from './board-state.mjs'
import { openBlockers } from './dependencies.mjs'
import { needsPr } from './review-rules.mjs'

export const MAX_LABELS = 8
const LABEL_MAX = 24
const STUCK_MS = 3 * 86400000

/** Labels from text or a list: letters, digits, `-`, `_`, `/` and `.`; lower case; no repeats. */
export function cleanLabels(value) {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/)
  const out = []
  for (const part of parts) {
    const label = String(part).trim().replace(/^#/, '').toLowerCase().slice(0, LABEL_MAX)
    if (/^[\p{L}\p{N}][\p{L}\p{N}_./-]*$/u.test(label) && !out.includes(label)) out.push(label)
  }
  return out.slice(0, MAX_LABELS)
}

export const QUICK_FILTERS = [
  { key: 'needs-you', label: 'Needs you' },
  { key: 'ci-failing', label: 'CI failing' },
  { key: 'no-pr', label: 'No PR yet' },
  { key: 'stuck', label: 'Stuck' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'high', label: 'High priority' }
]

/** Which quick filters a workspace card matches on `board`. */
export function workspaceFlags(board, ws, now = Date.now()) {
  const flags = new Set()
  if (ws.status?.state === 'permission') flags.add('needs-you')
  if (ws.pr?.state === 'OPEN' && ws.pr.checks === 'failing') flags.add('ci-failing')
  const col = columnFor(board, ws)
  if (needsPr(ws, col)) flags.add('no-pr')
  const i = board.columns.findIndex((c) => c.id === col)
  const since = board.placedAt?.[ws.id]
  if (i > 0 && i < board.columns.length - 1 && since && now - since > STUCK_MS) flags.add('stuck')
  return flags
}

/** Which quick filters a task card matches. */
export function taskFlags(state, task, workspaces) {
  const flags = new Set()
  if (task.priority === 'high') flags.add('high')
  if (openBlockers(state, task, workspaces).length) flags.add('blocked')
  return flags
}

/**
 * Whether a card passes the filters. `quick` is the set of toggled quick filters: a card passes if
 * it matches any of them (none toggled lets every card through). `label` keeps only tasks with it.
 */
export function passesFilters(flags, labels, { quick, label }) {
  if (label && !(labels ?? []).includes(label)) return false
  if (!quick?.size) return true
  for (const key of quick) if (flags.has(key)) return true
  return false
}

/**
 * Whether a Done card is old enough to hide behind "Show archived". `since` is when it reached
 * Done (or was removed); a card with no known time is never archived.
 */
export function isArchived(board, since, now = Date.now()) {
  const days = board.archiveAfterDays ?? 0
  return days > 0 && Number.isFinite(since) && since > 0 && now - since > days * 86400000
}
