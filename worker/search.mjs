// Search everything: every board's tasks, workspaces and Removed records, by title, details,
// notes, labels and history. Pure; the worker runs it because card history stays in the worker.
import { belongsTo } from './board-state.mjs'

export const MAX_RESULTS = 30
// History the board writes about itself ("Task created", "Moved to Done", "Agent working"): it
// is on nearly every card, so searching it would match everything. Notes, replies, PRs, reviews,
// merges, failures and starts are still searched.
const BOOKKEEPING = new Set(['created', 'edited', 'moved', 'restored', 'agent-working', 'agent-finished', 'ci-passing'])
const SNIPPET = 90

// A short piece of `text` around the first match, with … where it was cut.
function snippet(text, q) {
  const flat = String(text).replace(/\s+/g, ' ')
  const at = flat.toLowerCase().indexOf(q)
  if (at < 0) return ''
  const start = Math.max(0, at - 30)
  const end = Math.min(flat.length, start + SNIPPET)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

/**
 * Cards matching `query` (case ignored, 2+ characters): `{ kind, id, boardId, name, where,
 * snippet }`, where says which field matched first. Title matches come first.
 */
export function searchCards(state, workspaces, query) {
  const q = String(query ?? '').trim().toLowerCase()
  if (q.length < 2) return []
  const results = []
  const firstMatch = (fields) => fields.find(([, text]) => String(text ?? '').toLowerCase().includes(q))
  const history = (id) => (state.activity[id] ?? []).filter((e) => !BOOKKEEPING.has(e.kind)).map((e) => ['history', e.text])
  const notes = (list) => (list ?? []).map((n) => ['note', n.text])

  for (const t of state.tasks) {
    const hit = firstMatch([['title', t.title], ['label', (t.labels ?? []).map((l) => `#${l}`).join(' ')], ['description', t.description],
      ['criteria', t.criteria], ...t.checklist.map((c) => ['checklist', c.text]), ...notes(t.notes), ...history(t.id)])
    if (hit) results.push({ kind: 'task', id: t.id, boardId: t.boardId, name: t.title, where: hit[0], snippet: snippet(hit[1], q) })
  }
  for (const w of workspaces) {
    const board = state.boards.find((b) => belongsTo(b, w))
    if (!board) continue
    const hit = firstMatch([['title', w.name], ['branch', w.branch], ['project', w.project], ...notes(state.cardMeta?.[w.id]?.notes), ...history(w.id)])
    if (hit) results.push({ kind: 'workspace', id: w.id, boardId: board.id, name: w.name, where: hit[0], snippet: snippet(hit[1], q) })
  }
  for (const d of state.done) {
    const hit = firstMatch([['title', d.name], ['branch', d.branch], ['project', d.project], ...notes(d.notes), ...history(d.workspaceId)])
    if (hit) results.push({ kind: 'removed', id: d.id, boardId: d.boardId, name: d.name, where: hit[0], snippet: snippet(hit[1], q) })
  }
  // Titles first, history last, so a word in an old event never pushes out a real match.
  const rank = (r) => (r.where === 'title' ? 0 : r.where === 'history' ? 2 : 1)
  return results.sort((a, b) => rank(a) - rank(b)).slice(0, MAX_RESULTS)
}
