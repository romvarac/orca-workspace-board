// A short standup text for one board: what got done, went to review or started in a period, what
// needs attention now, and what is stuck. Built from card history; pure.
import { dueStatus } from './card-meta.mjs'
import { belongsTo, columnFor, doneColumn } from './board-state.mjs'

const STUCK_MS = 3 * 86400000

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

function sinceLabel(hours) {
  return hours >= 48 && hours % 24 === 0 ? `last ${plural(hours / 24, 'day', 'days')}` : `last ${plural(hours, 'hour', 'hours')}`
}

/**
 * The standup for `board` over the last `hours`. `workspaces` are the live ones with their status
 * and pull or merge request (`pr`), as the board shows them.
 */
export function buildStandup(state, board, workspaces, hours = 24, now = Date.now()) {
  const since = now - hours * 3600000
  const done = doneColumn(board)
  const live = workspaces.filter((w) => belongsTo(board, w))
  const names = new Map()
  for (const w of live) names.set(w.id, w.project ? `${w.name} (${w.project})` : w.name)
  for (const t of state.tasks.filter((x) => x.boardId === board.id)) names.set(t.id, t.title)
  for (const d of state.done.filter((x) => x.boardId === board.id)) {
    if (!names.has(d.workspaceId)) names.set(d.workspaceId, d.project ? `${d.name} (${d.project})` : d.name)
  }

  const sections = { done: [], review: [], started: [] }
  for (const [id, name] of names) {
    const recent = (state.activity[id] ?? []).filter((e) => e.at >= since)
    if (!recent.length) continue
    const last = (test) => [...recent].reverse().find(test)
    const finished = last((e) => e.kind === 'merged' || (e.kind === 'moved' && e.col === done))
    const reviewed = last((e) => e.kind === 'moved' && e.col === 'in-review')
    const started = last((e) => e.kind === 'started' || e.kind === 'agent-working' || (e.kind === 'moved' && e.col === 'in-progress'))
    if (finished) sections.done.push(`- ${name}: ${finished.text}`)
    else if (reviewed) sections.review.push(`- ${name}: ${reviewed.text}`)
    else if (started) sections.started.push(`- ${name}: ${started.text}`)
  }
  for (const d of state.done.filter((x) => x.boardId === board.id && x.removedAt >= since)) {
    const name = names.get(d.workspaceId) ?? d.name
    if (!sections.done.some((line) => line.startsWith(`- ${name}:`))) sections.done.push(`- ${name}: workspace removed`)
  }

  const attention = []
  for (const w of live) {
    const why = []
    if (w.status?.state === 'permission') why.push('agent needs you')
    if (w.pr?.checks === 'failing') why.push('CI failing')
    if (w.pr?.label === 'Changes requested') why.push('changes requested')
    if (why.length) attention.push(`- ${names.get(w.id)}: ${why.join(', ')}`)
  }

  const stuck = []
  const middle = new Set(board.columns.slice(1, -1).map((c) => c.id))
  for (const w of live) {
    const col = columnFor(board, w)
    const at = board.placedAt?.[w.id]
    if (middle.has(col) && at && now - at > STUCK_MS) {
      const days = Math.floor((now - at) / 86400000)
      stuck.push(`- ${names.get(w.id)}: ${board.columns.find((c) => c.id === col).name} for ${plural(days, 'day', 'days')}`)
    }
  }

  // Due: overdue, today and the next 2 days, for cards not yet in the last column.
  const due = []
  const dueLine = (name, d) => { const st = dueStatus(d, now); if (st && st.state !== 'later') due.push({ days: st.days, line: `- ${name}: ${st.label.toLowerCase()}` }) }
  for (const t of state.tasks.filter((x) => x.boardId === board.id && x.col !== done)) dueLine(t.title, t.due)
  for (const w of live) if (columnFor(board, w) !== done) dueLine(names.get(w.id), state.cardMeta?.[w.id]?.due)

  const blocks = [`Standup: ${board.name} (${sinceLabel(hours)})`]
  const add = (title, lines) => { if (lines.length) blocks.push(`${title}\n${lines.join('\n')}`) }
  add('Done', sections.done)
  add('In review', sections.review)
  add('Started', sections.started)
  add('Due', due.sort((x, y) => x.days - y.days).map((d) => d.line))
  add('Needs attention now', attention)
  add('Stuck', stuck)
  if (blocks.length === 1) blocks.push('Nothing moved, and nothing needs attention.')
  return blocks.join('\n\n')
}
