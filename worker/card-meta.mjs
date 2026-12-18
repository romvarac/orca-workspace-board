// Due dates and notes on cards. Pure. Tasks keep theirs on the task; a workspace keeps its in
// `state.cardMeta[workspaceId]` (`{ due, notes }`), which Start fills from the task it came from.
import { localDay } from './autopilot.mjs'
import { priorityRank } from './task-details.mjs'

export const MAX_NOTES = 20
export const NOTE_MAX = 1000
export const MAX_CARD_META = 500
const SOON_DAYS = 2
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

/** A real calendar date as YYYY-MM-DD, or ''. */
export function cleanDue(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''))
  if (!m) return ''
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? m[0] : ''
}

const dayNumber = (day) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / 86400000

/**
 * How a due date stands today: `{ state, days, label }` with state overdue, today, soon (within
 * 2 days) or later; null when there is no due date.
 */
export function dueStatus(due, now = Date.now()) {
  if (!cleanDue(due)) return null
  const days = dayNumber(due) - dayNumber(localDay(now))
  if (days < 0) return { state: 'overdue', days, label: `Overdue ${-days}d` }
  if (days === 0) return { state: 'today', days, label: 'Due today' }
  if (days === 1) return { state: 'soon', days, label: 'Due tomorrow' }
  const when = new Date(Date.UTC(1970, 0, 1 + dayNumber(due)))
  const label = `Due ${when.toLocaleDateString([], { timeZone: 'UTC', ...(days < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' }) })}`
  return { state: days <= SOON_DAYS ? 'soon' : 'later', days, label }
}

/** Quick add's `due:` word: today, tomorrow, mon…sun (the next one, today included), +3d, or a date. */
export function parseDueWord(word, now = Date.now()) {
  const w = String(word ?? '').toLowerCase()
  const shift = (n) => localDay(new Date(now).setDate(new Date(now).getDate() + n))
  if (w === 'today') return shift(0)
  if (w === 'tomorrow') return shift(1)
  const plus = /^\+(\d{1,3})d$/.exec(w)
  if (plus) return shift(Number(plus[1]))
  const wd = WEEKDAYS.indexOf(w.slice(0, 3))
  if (wd >= 0 && WEEKDAYS[wd].startsWith(w.slice(0, 3)) && w.length >= 3) return shift((wd - new Date(now).getDay() + 7) % 7)
  return cleanDue(w)
}

/** Earliest due date first (none last), then priority, then oldest: Autopilot's and the columns' order. */
export function byDueThenPriority(a, b) {
  const da = cleanDue(a.due)
  const db = cleanDue(b.due)
  if (da !== db) return !da ? 1 : !db ? -1 : da.localeCompare(db)
  return priorityRank(a) - priorityRank(b) || a.createdAt - b.createdAt
}

/** Notes, newest last, each `{ id, text, at }`. */
export function cleanNotes(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((n) => typeof n?.id === 'string' && typeof n.text === 'string' && n.text.trim())
    .map((n) => ({ id: n.id.slice(0, 60), text: n.text.trim().slice(0, NOTE_MAX), at: Number(n.at) || 0 }))
    .slice(-MAX_NOTES)
}

/** `{ [workspaceId]: { due, notes } }`, empty entries dropped, capped. */
export function cleanCardMeta(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [id, meta] of Object.entries(raw).slice(-MAX_CARD_META)) {
    const due = cleanDue(meta?.due)
    const notes = cleanNotes(meta?.notes)
    if (id.length <= 1024 && (due || notes.length)) out[id] = { due, notes }
  }
  return out
}
