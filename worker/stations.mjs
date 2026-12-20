// Stations: a column names an agent and a prompt, and a card entering the column starts that
// agent in its workspace (say, a reviewer different from the builder). Pure: the worker asks
// what is due, marks it with markStation, and launches the agent.
import { START_AGENTS, STATIONS_MAX, STATION_PROMPT_MAX, belongsTo, columnFor } from './board-state.mjs'
import { BUSY, overBudget, startsToday } from './loop.mjs'
import { localDay } from './autopilot.mjs'

/** Terminals kept per workspace, so "ask for a PR" can tell a station's from the builder's. */
export const STATIONS_KEPT_TERMINALS = 10

/**
 * Reads the settings text, one station per line: `Column name: agent: prompt`. The column is
 * matched by name, ignoring case; the prompt may itself contain colons. Bad lines go to
 * `errors` with their line number, and the rest are kept.
 */
export function parseStations(text, columns) {
  const stations = []
  const errors = []
  const lines = String(text ?? '').split('\n').map((raw, i) => ({ line: raw.trim(), n: i + 1 })).filter((l) => l.line)
  for (const { line, n } of lines) {
    if (stations.length >= STATIONS_MAX) {
      errors.push(`Line ${n}: at most ${STATIONS_MAX} stations`)
      continue
    }
    const first = line.indexOf(':')
    const second = first < 0 ? -1 : line.indexOf(':', first + 1)
    if (second < 0) {
      errors.push(`Line ${n}: write it as "Column name: agent: prompt"`)
      continue
    }
    const name = line.slice(0, first).trim()
    const agent = line.slice(first + 1, second).trim().toLowerCase()
    const prompt = line.slice(second + 1).trim()
    const column = columns.find((c) => c.name.toLowerCase() === name.toLowerCase())
    if (!column) errors.push(`Line ${n}: no column named "${name}"`)
    else if (!START_AGENTS.includes(agent)) errors.push(`Line ${n}: unknown agent "${agent}"`)
    else if (!prompt) errors.push(`Line ${n}: the prompt is empty`)
    else if (prompt.length > STATION_PROMPT_MAX) errors.push(`Line ${n}: the prompt is longer than ${STATION_PROMPT_MAX} characters`)
    else stations.push({ col: column.id, agent, prompt })
  }
  return { stations, errors }
}

/** The inverse of parseStations, for the settings form. */
export function stationsText(stations, columns) {
  return stations
    .map((s) => ({ name: columns.find((c) => c.id === s.col)?.name, s }))
    .filter((x) => x.name)
    .map(({ name, s }) => `${name}: ${s.agent}: ${s.prompt}`)
    .join('\n')
}

/**
 * The station runs due now: a workspace whose column on a board has a station, once per entry
 * into the column (`key` is the column and when the card entered it). One run per workspace, from
 * the first board that has one due. A card that entered the column before the station was saved gets no run. Skipped like the loop's actions: board paused or stations off,
 * agent busy, card over its token budget, and the board's daily cap (shared with the loop).
 */
export function dueStations(state, workspaces, now) {
  const runs = []
  const used = new Map(state.boards.map((b) => [b.id, startsToday(b, now)]))
  for (const ws of workspaces) {
    if (BUSY.has(ws.status?.state)) continue
    for (const board of state.boards) {
      if (!board.stationsOn || board.automationPaused || !belongsTo(board, ws)) continue
      const col = columnFor(board, ws)
      const station = board.stations.find((s) => s.col === col)
      const placed = board.placedAt[ws.id]
      if (!station || !placed || placed < station.since) continue
      const key = `${col}:${placed}`
      if (board.stationSeen[ws.id] === key || overBudget(board, ws) || used.get(board.id) >= board.loopCap) continue
      used.set(board.id, used.get(board.id) + 1)
      runs.push({ workspaceId: ws.id, boardId: board.id, station, key })
      break
    }
  }
  return runs
}

/** Records a station run as handled, and counts it for today. */
export function markStation(state, run, now) {
  const board = state.boards.find((b) => b.id === run.boardId)
  if (!board) return
  board.stationSeen[run.workspaceId] = run.key
  board.loopCount = startsToday(board, now) + 1
  board.loopDay = localDay(now)
}
