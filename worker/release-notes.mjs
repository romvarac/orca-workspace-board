// Release notes for one board: the cards that finished in a period, grouped by project, with
// their request numbers, ready to paste. Built from card history and local data only; pure.
import { belongsTo, doneColumn } from './board-state.mjs'
import { localDay } from './backup.mjs'

const OTHER = 'Other'
const REQUEST_IN_TEXT = /\((PR #\d+|MR !\d+)\b/

const requestLabel = (pr) => (pr?.number ? `${pr.kind === 'MR' ? 'MR !' : 'PR #'}${pr.number}` : null)

/**
 * The notes for `board` over `[fromMs, toMs)`. `workspaces` are the live ones with their pull or
 * merge request (`pr`), as the board shows them.
 */
export function buildReleaseNotes(state, board, workspaces, fromMs, toMs) {
  const done = doneColumn(board)
  const live = new Map(workspaces.filter((w) => belongsTo(board, w)).map((w) => [w.id, w]))
  const tasks = new Map(state.tasks.filter((t) => t.boardId === board.id).map((t) => [t.id, t]))
  const removed = new Map(state.done.filter((d) => d.boardId === board.id).map((d) => [d.workspaceId, d]))

  const groups = new Map()
  for (const id of new Set([...live.keys(), ...tasks.keys(), ...removed.keys()])) {
    const moves = (state.activity[id] ?? []).filter((e) => e.kind === 'moved' && e.board === board.id)
    const last = moves.at(-1)
    if (last?.col !== done || last.at < fromMs || last.at >= toMs) continue
    const ws = live.get(id)
    const record = removed.get(id)
    const name = ws?.name ?? tasks.get(id)?.title ?? record.name
    const request = requestLabel(ws?.pr) ?? last.text.match(REQUEST_IN_TEXT)?.[1]
    const project = ws?.project || record?.project || OTHER
    if (!groups.has(project)) groups.set(project, [])
    groups.get(project).push({ name, line: request ? `- ${name} (${request})` : `- ${name}` })
  }

  const blocks = [`Release notes: ${board.name}, ${localDay(fromMs)} to ${localDay(toMs - 1)}`]
  const byName = (a, b) => a.localeCompare(b)
  for (const project of [...groups.keys()].sort(byName)) {
    const lines = groups.get(project).sort((a, b) => byName(a.name, b.name)).map((c) => c.line)
    blocks.push(`${project}\n${lines.join('\n')}`)
  }
  if (blocks.length === 1) blocks.push('Nothing finished in this period.')
  return blocks.join('\n\n')
}
