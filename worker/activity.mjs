// Each card's history: what happened to it and when. Pure; the worker writes entries as things
// happen and the panel shows them in the card's drawer.

const PER_CARD = 40
const MAX_CARDS = 600
const TEXT_MAX = 200
const KEEP_MS = 30 * 86400000

/** Repairs stored activity: `{ [cardId]: [{ at, text }] }`. */
export function cleanActivity(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [id, entries] of Object.entries(raw)) {
    if (!Array.isArray(entries)) continue
    const clean = entries
      .filter((e) => e && typeof e.text === 'string' && Number.isFinite(e.at))
      .map((e) => ({
        at: e.at,
        text: e.text.slice(0, TEXT_MAX),
        ...(typeof e.kind === 'string' && e.kind ? { kind: e.kind.slice(0, 30) } : {}),
        ...(typeof e.col === 'string' && e.col ? { col: e.col.slice(0, 60) } : {}),
        ...(typeof e.board === 'string' && e.board ? { board: e.board.slice(0, 80) } : {})
      }))
      .slice(-PER_CARD)
    if (clean.length) out[id] = clean
  }
  return out
}

/**
 * Adds one entry to a card's history, keeping the newest PER_CARD and the MAX_CARDS busiest cards.
 * `kind` says what happened (moved, started, merged, needs-you…) so summaries need not parse text;
 * `col` is the column a move went to, and `board` the board it happened on.
 */
export function addEntry(state, cardId, text, at = Date.now(), kind = '', col = '', board = '') {
  if (!cardId || !text) return
  state.activity ??= {}
  const list = (state.activity[cardId] ??= [])
  list.push({
    at,
    text: String(text).replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX),
    ...(kind ? { kind } : {}),
    ...(col ? { col } : {}),
    ...(board ? { board } : {})
  })
  if (list.length > PER_CARD) list.splice(0, list.length - PER_CARD)
  const ids = Object.keys(state.activity)
  if (ids.length > MAX_CARDS) {
    ids.sort((a, b) => state.activity[a].at(-1).at - state.activity[b].at(-1).at)
    for (const id of ids.slice(0, ids.length - MAX_CARDS)) delete state.activity[id]
  }
}

/** Moves a card's history to a new id, as when a task becomes a workspace. */
export function carryActivity(state, fromId, toId) {
  const from = state.activity[fromId]
  if (!from) return
  state.activity[toId] = [...from, ...(state.activity[toId] ?? [])].slice(-PER_CARD)
  delete state.activity[fromId]
}

/** Drops the history of cards that are gone and quiet for KEEP_MS. */
export function pruneActivity(state, liveIds, now = Date.now()) {
  for (const [id, list] of Object.entries(state.activity)) {
    if (!liveIds.has(id) && now - list.at(-1).at > KEEP_MS) delete state.activity[id]
  }
}

/**
 * Agent and review changes worth a line in a card's history, from how each workspace was last
 * time (`previous`, as diffAlerts keeps it) and now. First sight of a workspace adds nothing.
 */
export function activityChanges(previous, workspaces) {
  const changes = []
  for (const ws of workspaces) {
    const was = previous[ws.id]
    if (!was) continue
    const state = ws.status?.state
    if (state !== was.state) {
      if (state === 'working') changes.push({ id: ws.id, kind: 'agent-working', text: 'Agent started working' })
      else if (state === 'permission') changes.push({ id: ws.id, kind: 'needs-you', text: 'Agent needs you' })
      else if (state === 'done' && (was.state === 'working' || was.state === 'permission')) changes.push({ id: ws.id, kind: 'agent-finished', text: 'Agent finished' })
    }
    const pr = ws.pr
    const name = pr ? `${pr.kind === 'MR' ? 'MR !' : 'PR #'}${pr.number}` : ''
    if (pr && pr.number !== was.prNumber) changes.push({ id: ws.id, kind: 'pr-opened', text: `${name} opened` })
    if (pr?.checks === 'failing' && !was.ciFailing) changes.push({ id: ws.id, kind: 'ci-failing', text: `${name}: CI failing` })
    if (pr?.checks === 'passing' && was.ciFailing) changes.push({ id: ws.id, kind: 'ci-passing', text: `${name}: CI passing again` })
    if (pr && pr.label !== was.label && ['Approved', 'Changes requested', 'Ready to merge'].includes(pr.label)) {
      changes.push({ id: ws.id, kind: 'review', text: `${name}: ${pr.label.toLowerCase()}` })
    }
    if (pr?.state === 'MERGED' && !was.merged) changes.push({ id: ws.id, kind: 'merged', text: `${name} merged` })
  }
  return changes
}
