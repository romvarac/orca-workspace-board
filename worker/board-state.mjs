// Pure board logic: no Orca calls, so it can be checked with plain Node.
import { cleanTemplates } from './templates.mjs'
import { cleanCardMeta, cleanDue, cleanNotes } from './card-meta.mjs'
import { cleanTaskDetails, cleanTemplate } from './task-details.mjs'
import { addEntry, cleanActivity } from './activity.mjs'
import { cleanReviewers } from './review-rules.mjs'
import { cleanBlockedBy } from './dependencies.mjs'
import { cleanLabels } from './filters.mjs'
import { cleanFeatures } from './features.mjs'

export const STORE_KEY = 'boards-v1'
export const MAX_BOARDS = 20
export const MAX_COLUMNS = 10
export const MAX_TASKS = 500
export const MAX_DONE = 300
const DAY_MS = 86400000
export const DONE_KEEP_MS = 30 * DAY_MS
// How long to remember a workspace Orca stopped listing, to name it if its removal arrives late.
const SEEN_KEEP_MS = 7 * DAY_MS
const NAME_MAX = 60
const TITLE_MAX = 200

/** Agents Start and Autopilot may launch: Orca's names for them. */
export const START_AGENTS = ['claude', 'codex', 'cursor', 'opencode', 'copilot', 'amp', 'goose']
export const AUTOPILOT_CAP_MAX = 20
export const LOOP_CAP_MAX = 50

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
    tasks: [],
    done: [],
    lastSeen: {},
    activity: {},
    sessionLinks: {},
    templates: [],
    cardMeta: {},
    devStatus: {},
    mergeWatches: {},
    features: []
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

export const STATIONS_MAX = 10
export const STATION_PROMPT_MAX = 2000

/** Stations a board may keep: a known column and agent, a prompt of 1-2000 characters, at most 10. */
function cleanStations(stations, columns, existing) {
  if (!Array.isArray(stations)) return []
  const out = []
  for (const s of stations) {
    const prompt = typeof s?.prompt === 'string' ? s.prompt.trim() : ''
    if (!columns.some((c) => c.id === s?.col) || !START_AGENTS.includes(s?.agent)) continue
    if (prompt.length < 1 || prompt.length > STATION_PROMPT_MAX) continue
    // `since` is when this station was saved: only cards that enter the column after it get a run.
    const same = (existing ?? []).find((e) => e?.col === s.col && e.agent === s.agent && e.prompt === prompt && Number.isFinite(e.since) && e.since >= 0)
    out.push({ col: s.col, agent: s.agent, prompt, since: same ? same.since : Date.now() })
  }
  return out.slice(0, STATIONS_MAX)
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
export const ARCHIVE_DEFAULT_DAYS = 14

export function makeBoard(input, existing) {
  const columns = cleanColumns(input?.columns)
  const automationPaused = input?.automationPaused === true
  // A restore turns stations off; saving the board settings turns them on again.
  const stationsOn = (input?.stationsOn ?? existing?.stationsOn ?? true) !== false
  const stations = cleanStations(input?.stations, columns, existing?.stations)
  // Waking up (unpaused, or stations back on) stamps every station now, so cards that entered a
  // column while it slept do not all start their agents at once.
  const waking = (existing?.automationPaused === true && !automationPaused) || (existing?.stationsOn === false && stationsOn)
  return {
    id: existing?.id ?? newId('board'),
    name: cleanText(input?.name, NAME_MAX) || 'Untitled board',
    source: cleanSource(input?.source),
    columns,
    autoReview: input?.autoReview !== false,
    autoStart: input?.autoStart !== false,
    autoDone: input?.autoDone !== false,
    autoMerged: input?.autoMerged !== false,
    autoDev: input?.autoDev !== false,
    requireReady: input?.requireReady !== false,
    promptTemplate: cleanTemplate(input?.promptTemplate),
    // Start and Autopilot defaults: '' means none chosen.
    defaultProjectId: cleanText(input?.defaultProjectId, 200),
    defaultAgent: START_AGENTS.includes(input?.defaultAgent) ? input.defaultAgent : '',
    // New tasks start from this template unless another (or tpl:none) is given; '' for none.
    defaultTemplateId: cleanText(input?.defaultTemplateId, 100),
    defaultOpen: input?.defaultOpen === true,
    autopilot: input?.autopilot === true,
    autopilotCap: Number.isInteger(input?.autopilotCap) ? Math.min(Math.max(input.autopilotCap, 1), AUTOPILOT_CAP_MAX) : 5,
    // The factory loop: each automatic action is opt-in per board. See worker/loop.mjs.
    loop: { askPr: input?.loop?.askPr === true, fixCi: input?.loop?.fixCi === true, rebase: input?.loop?.rebase === true },
    loopCap: Number.isInteger(input?.loopCap) ? Math.min(Math.max(input.loopCap, 1), LOOP_CAP_MAX) : 10,
    // A card at or over this many tokens gets no automatic action; 0 means no budget.
    cardTokenBudget: Number.isInteger(input?.cardTokenBudget) && input.cardTokenBudget > 0 ? input.cardTokenBudget : 0,
    // The master switch: while on, nothing automatic runs on this board, and the settings are kept.
    automationPaused,
    // A column names an agent and a prompt; a card entering it starts that agent. See worker/stations.mjs.
    stations: waking ? stations.map((s) => ({ ...s, since: Date.now() })) : stations,
    stationsOn,
    stationSeen: existing?.stationSeen ?? {},
    // Asked to review each new pull or merge request of this board's workspaces.
    reviewers: cleanReviewers(input?.reviewers),
    reviewersAsked: existing?.reviewersAsked ?? {},
    // Autopilot waits while In review holds this many cards or more; 0 turns the gate off.
    reviewGate: Number.isInteger(input?.reviewGate) ? Math.min(Math.max(input.reviewGate, 0), 20) : 0,
    // Done cards older than this many days are hidden until "Show archived"; 0 never hides them.
    archiveAfterDays: Number.isInteger(input?.archiveAfterDays) ? Math.min(Math.max(input.archiveAfterDays, 0), 365) : ARCHIVE_DEFAULT_DAYS,
    // Remind to remove a merged card's workspace this many days after it entered Done; 0 never reminds.
    cleanupDays: Number.isInteger(input?.cleanupDays) ? Math.min(Math.max(input.cleanupDays, 0), 60) : 7,
    autopilotDay: existing?.autopilotDay ?? input?.autopilotDay ?? '',
    autopilotCount: existing?.autopilotCount ?? input?.autopilotCount ?? 0,
    autopilotPauseUntil: existing?.autopilotPauseUntil ?? input?.autopilotPauseUntil ?? 0,
    place: existing?.place ?? {},
    autoAt: existing?.autoAt ?? {},
    startAt: existing?.startAt ?? {},
    mergedSeen: existing?.mergedSeen ?? {},
    devSeen: existing?.devSeen ?? {},
    loopSeen: existing?.loopSeen ?? {},
    loopTries: existing?.loopTries ?? {},
    loopDay: existing?.loopDay ?? input?.loopDay ?? '',
    loopCount: existing?.loopCount ?? input?.loopCount ?? 0,
    // Terminals the board started for stations, per workspace: "ask for a PR" never goes to them.
    stationTerminals: existing?.stationTerminals ?? {},
    placedAt: existing?.placedAt ?? {},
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
    mergedSeen: b.mergedSeen && typeof b.mergedSeen === 'object' ? b.mergedSeen : {},
    devSeen: b.devSeen && typeof b.devSeen === 'object' ? b.devSeen : {},
    loopSeen: b.loopSeen && typeof b.loopSeen === 'object' ? b.loopSeen : {},
    loopTries: b.loopTries && typeof b.loopTries === 'object' ? b.loopTries : {},
    loopDay: typeof b.loopDay === 'string' ? b.loopDay : '',
    loopCount: Number.isInteger(b.loopCount) && b.loopCount >= 0 ? b.loopCount : 0,
    stationSeen: b.stationSeen && typeof b.stationSeen === 'object' ? b.stationSeen : {},
    stationTerminals: b.stationTerminals && typeof b.stationTerminals === 'object' ? b.stationTerminals : {},
    placedAt: b.placedAt && typeof b.placedAt === 'object' ? b.placedAt : {},
    reviewersAsked: b.reviewersAsked && typeof b.reviewersAsked === 'object' ? b.reviewersAsked : {},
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
          createdAt: Number(t.createdAt) || Date.now(),
          movedAt: Number(t.movedAt) || Number(t.createdAt) || Date.now(),
          ...(Number(t.autopilotSkipUntil) > 0 ? { autopilotSkipUntil: Number(t.autopilotSkipUntil) } : {}),
          blockedBy: cleanBlockedBy(t.blockedBy, t.id),
          labels: cleanLabels(t.labels),
          due: cleanDue(t.due),
          notes: cleanNotes(t.notes),
          ...(typeof t.projectId === 'string' && t.projectId && t.projectId.length <= 200 ? { projectId: t.projectId } : {}),
          ...cleanTaskDetails(t)
        }))
        .slice(0, MAX_TASKS)
    : []
  const done = Array.isArray(raw.done)
    ? raw.done
        .filter((d) => d && typeof d.id === 'string' && ids.has(d.boardId))
        .map((d) => ({
          id: d.id,
          boardId: d.boardId,
          workspaceId: String(d.workspaceId ?? ''),
          name: cleanText(d.name, TITLE_MAX) || 'Removed workspace',
          project: cleanText(d.project, TITLE_MAX),
          branch: cleanText(d.branch, TITLE_MAX),
          removedAt: Number(d.removedAt) || Date.now(),
          tokens: Number(d.tokens) || 0,
          notes: cleanNotes(d.notes)
        }))
        .slice(-MAX_DONE)
    : []
  const lastSeen = {}
  if (raw.lastSeen && typeof raw.lastSeen === 'object') {
    for (const [id, w] of Object.entries(raw.lastSeen)) {
      if (w && typeof w === 'object') lastSeen[id] = { name: String(w.name ?? ''), project: w.project ?? null, branch: w.branch ?? null, at: Number(w.at) || 0 }
    }
  }
  // Dev status per workspace, kept so `since` (and with it the Testing move and the attention
  // row) survives a restart.
  const devStatus = {}
  if (raw.devStatus && typeof raw.devStatus === 'object') {
    for (const [id, dev] of Object.entries(raw.devStatus)) {
      if (dev && typeof dev === 'object' && !Array.isArray(dev)) devStatus[id] = dev
    }
  }
  // The watch of the default branch after a merge from the board, per workspace (merge-watch.mjs).
  const mergeWatches = {}
  if (raw.mergeWatches && typeof raw.mergeWatches === 'object') {
    for (const [id, watch] of Object.entries(raw.mergeWatches)) {
      if (watch && typeof watch === 'object' && !Array.isArray(watch)) mergeWatches[id] = watch
    }
  }
  return { boards, tasks, done, lastSeen, activity: cleanActivity(raw.activity), sessionLinks: cleanSessionLinks(raw.sessionLinks), templates: cleanTemplates(raw.templates), cardMeta: cleanCardMeta(raw.cardMeta), devStatus, mergeWatches, features: cleanFeatures(raw.features, ids) }
}

export const MAX_SESSION_LINKS = 500

/** Agent sessions linked to workspaces by hand: `{ [sessionId]: workspaceId }`, capped. */
export function cleanSessionLinks(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [sessionId, workspaceId] of Object.entries(raw).slice(-MAX_SESSION_LINKS)) {
    if (sessionId.length <= 200 && typeof workspaceId === 'string' && workspaceId && workspaceId.length <= 1024) out[sessionId] = workspaceId
  }
  return out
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

/**
 * Puts a card in a column, remembers when, and adds a line to its history saying why
 * (`why` such as "agent finished", or empty for a move by hand). Returns whether it moved.
 */
export function moveCard(state, board, cardId, col, why = '', now = Date.now()) {
  if (board.place[cardId] === col) return false
  board.place[cardId] = col
  board.placedAt[cardId] = now
  const name = board.columns.find((c) => c.id === col)?.name ?? col
  const where = state.boards.length > 1 ? ` on ${board.name}` : ''
  addEntry(state, cardId, `Moved to ${name}${where}${why ? ` (${why})` : ''}`, now, 'moved', col, board.id)
  return true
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
      if (columnFor(board, ws) === 'in-progress') moveCard(state, board, ws.id, 'in-review', 'agent finished')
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
      if (columnFor(board, ws) === board.columns[0].id) moveCard(state, board, id, 'in-progress', 'agent started')
      changed = true
    }
  }
  return changed
}

/**
 * Moves a card to Done when its pull request is merged. `prs` maps workspace id to its PR, as
 * `toPr` gives it. `mergedSeen` remembers which PR was handled, so a card moved back stays.
 */
export function applyMerged(state, workspaces, prs) {
  let changed = false
  for (const ws of workspaces) {
    const pr = prs.get(ws.id)
    if (pr?.state !== 'MERGED') continue
    for (const board of state.boards) {
      if (!board.autoMerged || !belongsTo(board, ws)) continue
      if (board.mergedSeen[ws.id] === pr.number) continue
      board.mergedSeen[ws.id] = pr.number
      moveCard(state, board, ws.id, doneColumn(board), `${pr.kind === 'MR' ? 'MR !' : 'PR #'}${pr.number} merged`)
      changed = true
    }
  }
  return changed
}

const DEV_WATCHED = new Set(['in-progress', 'in-review', 'testing'])

/**
 * Whether some board would act on this workspace's dev status: a card between Todo and Done on a
 * board with the rule on. Dev status costs API calls, so it is read for these cards only.
 */
export function wantsDev(state, ws) {
  return state.boards.some((board) => board.autoDev && belongsTo(board, ws) && DEV_WATCHED.has(columnFor(board, ws)))
}

/**
 * Moves a card to Testing when its branch is on the dev branch. `devs` maps workspace id to its
 * dev status, as `readDev` gives it. `devSeen` remembers which arrival (`since`) was handled, so a
 * card moved back stays until the branch reaches dev again.
 */
export function applyOnDev(state, workspaces, devs) {
  let changed = false
  for (const ws of workspaces) {
    const dev = devs.get(ws.id)
    if (dev?.state !== 'on') continue
    for (const board of state.boards) {
      if (!board.autoDev || !hasColumn(board, 'testing') || !belongsTo(board, ws)) continue
      if (board.devSeen[ws.id] === dev.since) continue
      board.devSeen[ws.id] = dev.since
      const column = columnFor(board, ws)
      if (column === 'in-progress' || column === 'in-review') moveCard(state, board, ws.id, 'testing', `on ${dev.branch}`)
      changed = true
    }
  }
  return changed
}

/** Remembers what each listed workspace is called, so its Done record can name it after removal. */
export function rememberWorkspaces(state, workspaces, now = Date.now()) {
  for (const w of workspaces) {
    state.lastSeen[w.id] = { name: w.name, project: w.project ?? null, branch: w.branch ?? null, at: now }
  }
  for (const [id, w] of Object.entries(state.lastSeen)) {
    if (now - w.at > SEEN_KEEP_MS) delete state.lastSeen[id]
  }
}

/**
 * Adds a Done record on each board that showed a removed workspace. `removals` maps the
 * workspace id Orca reported to when it was removed. Only Orca's removal event calls this, never
 * a workspace that is merely missing from a list (an SSH host can be offline).
 */
export function archiveRemoved(state, removals, usage = new Map()) {
  let changed = false
  for (const [reported, removedAt] of removals) {
    const id = reported in state.lastSeen
      ? reported
      : Object.keys(state.lastSeen).find((k) => k.endsWith(reported))
    const seen = id && state.lastSeen[id]
    if (!seen) continue
    const ws = { id, ...seen }
    for (const board of state.boards) {
      if (!board.autoDone || !belongsTo(board, ws)) continue
      if (state.done.some((d) => d.boardId === board.id && d.workspaceId === id)) continue
      // Keep its token use, so stats still count it once the workspace is gone.
      const tokens = usage.get(id)?.tokens ?? 0
      // Its notes stay with the record; its due date has no meaning once the work is gone.
      const notes = state.cardMeta?.[id]?.notes ?? []
      state.done.push({ id: newId('done'), boardId: board.id, workspaceId: id, name: seen.name, project: seen.project ?? '', branch: seen.branch ?? '', removedAt, tokens, notes })
      changed = true
    }
    if (state.cardMeta) delete state.cardMeta[id]
    delete state.lastSeen[id]
  }
  return changed
}

/** Drops Done records past their keep time, and the oldest past the cap. */
export function pruneDone(state, now = Date.now()) {
  const before = state.done.length
  state.done = state.done.filter((d) => now - d.removedAt <= DONE_KEEP_MS).slice(-MAX_DONE)
  return state.done.length !== before
}

/** The column Done records sit in: Done, else the board's last column. */
export function doneColumn(board) {
  return hasColumn(board, 'done') ? 'done' : board.columns.at(-1).id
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

/**
 * Forgets placements, pins and auto-move memory of workspaces that are gone. Gone means Orca
 * reported it removed (archiveRemoved then drops it from lastSeen), or it has not been listed for
 * SEEN_KEEP_MS. One list without it is not enough: an offline SSH host leaves its workspaces out.
 */
export function pruneGone(state, workspaces) {
  const keep = new Set([...workspaces.map((w) => w.id), ...Object.keys(state.lastSeen ?? {})])
  let changed = false
  for (const board of state.boards) {
    for (const map of [board.place, board.autoAt, board.startAt, board.mergedSeen, board.devSeen, board.stationSeen, board.loopSeen, board.loopTries, board.stationTerminals, board.placedAt, board.reviewersAsked]) {
      for (const id of Object.keys(map)) {
        if (!keep.has(id)) {
          delete map[id]
          changed = true
        }
      }
    }
    const pinned = board.pinned.filter((id) => keep.has(id))
    if (pinned.length !== board.pinned.length) {
      board.pinned = pinned
      changed = true
    }
  }
  for (const map of [state.devStatus ?? {}, state.mergeWatches ?? {}]) {
    for (const id of Object.keys(map)) {
      if (!keep.has(id)) {
        delete map[id]
        changed = true
      }
    }
  }
  // A member is a task id until it starts, so tasks count as present too.
  const present = new Set([...keep, ...state.tasks.map((t) => t.id)])
  for (const feature of state.features ?? []) {
    const members = feature.members.filter((id) => present.has(id))
    if (members.length !== feature.members.length) {
      feature.members = members
      changed = true
    }
  }
  return changed
}
