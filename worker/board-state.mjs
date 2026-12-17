// Pure board logic: no Orca calls, so it can be checked with plain Node.

export const STORE_KEY = 'boards-v1'
export const MAX_BOARDS = 20
export const MAX_COLUMNS = 10
export const MAX_TASKS = 500
const NAME_MAX = 60
const TITLE_MAX = 200

export const FACTORY_COLUMNS = [
  { id: 'todo', name: 'Todo' },
  { id: 'in-progress', name: 'In progress', limit: 3 },
  { id: 'in-review', name: 'In review' },
  { id: 'testing', name: 'Testing' },
  { id: 'done', name: 'Done' }
]

const ACTIVE_AGENT = new Set(['working', 'permission'])

export function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export function defaultState() {
  return {
    boards: [makeBoard({ name: 'All workspaces', source: { kind: 'all' } })],
    tasks: []
  }
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

function cleanColumns(columns) {
  if (!Array.isArray(columns) || columns.length === 0) {
    return FACTORY_COLUMNS.map((c) => ({ ...c }))
  }
  const seen = new Set()
  const out = []
  for (const col of columns.slice(0, MAX_COLUMNS)) {
    const name = cleanText(col?.name, NAME_MAX)
    if (!name) continue
    let id = cleanText(col?.id, 40) || newId('col')
    if (seen.has(id)) id = newId('col')
    seen.add(id)
    const limit = Number.isInteger(col?.limit) && col.limit > 0 ? Math.min(col.limit, 99) : undefined
    out.push(limit ? { id, name, limit } : { id, name })
  }
  return out.length ? out : FACTORY_COLUMNS.map((c) => ({ ...c }))
}

function cleanSource(source) {
  const kind = source?.kind
  if (kind === 'prefix') return { kind, prefix: cleanText(source.prefix, 100) }
  if (kind === 'projects') {
    const projects = Array.isArray(source.projects)
      ? source.projects.map((p) => cleanText(p, 200)).filter(Boolean).slice(0, 50)
      : []
    return { kind, projects }
  }
  if (kind === 'manual') return { kind }
  return { kind: 'all' }
}

/** A board from panel input; keeps placements of an existing board it replaces. */
export function makeBoard(input, existing) {
  return {
    id: existing?.id ?? newId('board'),
    name: cleanText(input?.name, NAME_MAX) || 'Untitled board',
    source: cleanSource(input?.source),
    columns: cleanColumns(input?.columns),
    autoReview: input?.autoReview !== false,
    autoStart: input?.autoStart !== false,
    place: existing?.place ?? {},
    autoAt: existing?.autoAt ?? {},
    startAt: existing?.startAt ?? {},
    pinned: existing?.pinned ?? []
  }
}

/** Repairs whatever storage holds, so a damaged value never breaks the panel. */
export function normalizeState(raw) {
  if (!raw || !Array.isArray(raw.boards) || raw.boards.length === 0) return defaultState()
  const boards = raw.boards.slice(0, MAX_BOARDS).map((b) => ({
    ...makeBoard(b, b),
    place: b.place && typeof b.place === 'object' ? b.place : {},
    autoAt: b.autoAt && typeof b.autoAt === 'object' ? b.autoAt : {},
    startAt: b.startAt && typeof b.startAt === 'object' ? b.startAt : {},
    pinned: Array.isArray(b.pinned) ? b.pinned.filter((x) => typeof x === 'string') : []
  }))
  const ids = new Set(boards.map((b) => b.id))
  const tasks = Array.isArray(raw.tasks)
    ? raw.tasks
        .filter((t) => t && typeof t.id === 'string' && ids.has(t.boardId))
        .map((t) => ({
          id: t.id,
          boardId: t.boardId,
          title: cleanText(t.title, TITLE_MAX) || 'Untitled task',
          col: typeof t.col === 'string' ? t.col : '',
          createdAt: Number(t.createdAt) || Date.now()
        }))
        .slice(0, MAX_TASKS)
    : []
  return { boards, tasks }
}

export function cleanTaskTitle(title) {
  return cleanText(title, TITLE_MAX)
}

export function belongsTo(board, ws) {
  // Workspaces started from this board, or added by hand, always show on it.
  if (board.pinned.includes(ws.id)) return true
  const { source } = board
  if (source.kind === 'prefix') return !!source.prefix && (ws.branch ?? '').startsWith(source.prefix)
  if (source.kind === 'projects') return source.projects.includes(ws.project ?? '')
  if (source.kind === 'manual') return false
  return true
}

function hasColumn(board, id) {
  return board.columns.some((c) => c.id === id)
}

/** Column a workspace sits in on this board: where it was put, else by its agent status. */
export function columnFor(board, ws) {
  const placed = board.place[ws.id]
  if (placed && hasColumn(board, placed)) return placed
  if (ACTIVE_AGENT.has(ws.status?.state) && hasColumn(board, 'in-progress')) return 'in-progress'
  return board.columns[0].id
}

/**
 * Moves finished work to In review: an agent reports done while the card sits in In progress.
 * `autoAt` remembers which finish was handled, so moving the card back keeps it there.
 * Returns whether anything changed.
 */
export function applyAutoReview(state, workspaces) {
  let changed = false
  for (const board of state.boards) {
    if (!board.autoReview || !hasColumn(board, 'in-progress') || !hasColumn(board, 'in-review')) continue
    for (const ws of workspaces) {
      if (ws.status?.state !== 'done' || !belongsTo(board, ws)) continue
      const finishedAt = ws.status.lastActivityAt ?? 0
      if (board.autoAt[ws.id] === finishedAt) continue
      board.autoAt[ws.id] = finishedAt
      if (columnFor(board, ws) === 'in-progress') board.place[ws.id] = 'in-review'
      changed = true
    }
  }
  return changed
}

/**
 * Moves a card from the first column to In progress when its agent starts working.
 * `starts` maps workspace id to when that agent run started; `startAt` remembers handled runs,
 * so a card dragged back to Todo stays there until the agent's next run.
 */
export function applyAgentStarts(state, workspaces, starts) {
  let changed = false
  for (const [id, startedAt] of starts) {
    const ws = workspaces.find((w) => w.id === id)
    if (!ws) continue
    for (const board of state.boards) {
      if (!board.autoStart || !hasColumn(board, 'in-progress') || !belongsTo(board, ws)) continue
      if (board.startAt[id] === startedAt) continue
      board.startAt[id] = startedAt
      if (columnFor(board, ws) === board.columns[0].id) board.place[id] = 'in-progress'
      changed = true
    }
  }
  return changed
}

/** A workspace name from a task title: lower case, dashes, short. */
export function workspaceNameFor(title) {
  const slug = String(title ?? '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '')
  return slug || 'task'
}

/** Drops placements of workspaces that no longer exist, so storage does not grow forever. */
export function pruneGone(state, workspaces) {
  const live = new Set(workspaces.map((w) => w.id))
  let changed = false
  for (const board of state.boards) {
    for (const map of [board.place, board.autoAt, board.startAt]) {
      for (const id of Object.keys(map)) {
        if (!live.has(id)) {
          delete map[id]
          changed = true
        }
      }
    }
    const pinned = board.pinned.filter((id) => live.has(id))
    if (pinned.length !== board.pinned.length) {
      board.pinned = pinned
      changed = true
    }
  }
  return changed
}
