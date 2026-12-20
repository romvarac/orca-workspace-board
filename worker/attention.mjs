// Everything waiting on the person, across all boards: one row per workspace or task, each with
// why it needs attention and what to do. Pure, so the panel builds the list and tests check it.
import { belongsTo, columnFor, doneColumn } from './board-state.mjs'
import { mergeEligibility } from './merge-rules.mjs'
import { needsPr } from './review-rules.mjs'
import { dueStatus } from './card-meta.mjs'

const STUCK_MS = 3 * 86400000
const DEV_WAIT_MS = 2 * 86400000
const FIX_LABELS = new Set(['Changes requested', 'Open threads', 'Conflicts'])
// Most urgent first: an agent blocked on you beats a red build beats a review to act on.
const ORDER = ['needs-you', 'ci-failing', 'changes', 'due', 'ready-to-merge', 'no-pr', 'dev-waiting', 'stuck', 'autopilot-failed']

const isLocal = (ws) => !ws.hostId || ws.hostId === 'local'
const days = (ms) => Math.floor(ms / 86400000)

/** The rows, most urgent first. `data`: { boards, tasks, workspaces } as the board snapshot has. */
export function attentionItems(data, now = Date.now()) {
  const items = []
  for (const ws of data.workspaces) {
    const boards = data.boards.filter((b) => belongsTo(b, ws))
    const reasons = []
    const pr = ws.pr
    if (ws.status?.state === 'permission') reasons.push({ key: 'needs-you', label: 'Agent needs you', action: 'reply' })
    if (pr?.state === 'OPEN' && pr.checks === 'failing') reasons.push({ key: 'ci-failing', label: 'CI failing', action: isLocal(ws) ? 'fix' : 'open' })
    if (pr?.state === 'OPEN' && FIX_LABELS.has(pr.label)) reasons.push({ key: 'changes', label: pr.label, action: isLocal(ws) ? 'fix' : 'open' })
    if (isLocal(ws) && mergeEligibility(pr).ok) reasons.push({ key: 'ready-to-merge', label: 'Ready to merge', action: 'merge' })
    const wsDue = dueStatus(data.cardMeta?.[ws.id]?.due, now)
    const finished = boards.length > 0 && boards.every((b) => columnFor(b, ws) === doneColumn(b))
    if (!finished && (wsDue?.state === 'overdue' || wsDue?.state === 'today')) reasons.push({ key: 'due', label: wsDue.label, action: 'open' })
    const firstCol = boards[0] ? columnFor(boards[0], ws) : null
    if (needsPr(ws, firstCol)) reasons.push({ key: 'no-pr', label: 'No PR yet', action: 'ask-pr' })
    // Passed dev but never went on to prod. Same cause as "stuck", so it takes that row's place.
    const devSince = ws.dev?.state === 'on' ? ws.dev.since : null
    const devWaiting = devSince && ws.prChecked && pr?.state !== 'OPEN' && pr?.state !== 'MERGED' && now - devSince > DEV_WAIT_MS
    if (devWaiting) reasons.push({ key: 'dev-waiting', label: `On dev ${days(now - devSince)} days, no prod request`, action: 'ask-pr' })
    for (const board of devWaiting ? [] : boards) {
      const col = columnFor(board, ws)
      const middle = board.columns.findIndex((c) => c.id === col)
      const since = board.placedAt?.[ws.id]
      if (middle > 0 && middle < board.columns.length - 1 && since && now - since > STUCK_MS) {
        const name = board.columns[middle].name
        reasons.push({ key: 'stuck', label: `${name} for ${days(now - since)} days${data.boards.length > 1 ? ` on ${board.name}` : ''}`, action: 'open' })
        break
      }
    }
    if (reasons.length) items.push({ kind: 'workspace', id: ws.id, name: ws.name, project: ws.project ?? '', boards: boards.map((b) => b.name), reasons, ws })
  }
  for (const task of data.tasks) {
    const board = data.boards.find((b) => b.id === task.boardId)
    const reasons = []
    const due = dueStatus(task.due, now)
    const inDone = board && task.col === doneColumn(board)
    if (!inDone && (due?.state === 'overdue' || due?.state === 'today')) reasons.push({ key: 'due', label: due.label, action: 'details' })
    if (task.autopilotSkipUntil > now) reasons.push({ key: 'autopilot-failed', label: 'Autopilot could not start it', action: 'details' })
    if (reasons.length) items.push({ kind: 'task', id: task.id, name: task.title, project: '', boards: board ? [board.name] : [], reasons, task })
  }
  const rank = (item) => Math.min(...item.reasons.map((r) => ORDER.indexOf(r.key)))
  return items.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}
