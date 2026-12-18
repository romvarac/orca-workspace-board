// The morning digest: one notification a day, at a time the person sets, saying what waits on
// them. Pure; the worker decides when and sends it.
import { attentionItems } from './attention.mjs'
import { localDay } from './autopilot.mjs'

export const DIGEST_LAST_KEY = 'digest-last'
const TOP_NAMES = 3

/** Minutes after midnight from "8:30" or "08:30" (24-hour), or null when empty or not a time. */
export function parseDigestTime(value) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(value ?? ''))
  if (!m || +m[1] > 23 || +m[2] > 59) return null
  return +m[1] * 60 + +m[2]
}

/**
 * Whether to send today's digest now: a time is set, it has passed, and none went out today.
 * Orca opened after the time still gets it that day; a day Orca stays closed is skipped.
 */
export function digestIsDue(time, lastDay, now = Date.now()) {
  const at = parseDigestTime(time)
  if (at === null || lastDay === localDay(now)) return false
  const d = new Date(now)
  return d.getHours() * 60 + d.getMinutes() >= at
}

const COUNTS = [
  ['overdue', 'overdue'],
  ['today', 'due today'],
  ['needs-you', 'need you'],
  ['ci-failing', 'CI failing'],
  ['changes', 'with review changes'],
  ['ready-to-merge', 'ready to merge']
]

/** The notification `{ title, body }`, from the board snapshot's data. */
export function buildDigest(data, now = Date.now()) {
  const items = attentionItems(data, now)
  const counts = Object.fromEntries(COUNTS.map(([key]) => [key, 0]))
  for (const item of items) {
    for (const r of item.reasons) {
      if (r.key === 'due') counts[r.label === 'Due today' ? 'today' : 'overdue']++
      else if (r.key in counts) counts[r.key]++
    }
  }
  const parts = COUNTS.filter(([key]) => counts[key]).map(([key, words]) => `${counts[key]} ${words}`)
  if (!parts.length) return { title: 'Board: nothing waiting on you', body: 'Nothing is overdue, due today, or waiting on you.' }
  const first = items.slice(0, TOP_NAMES).map((i) => `${i.name} (${i.reasons[0].label})`)
  return { title: `Board: ${parts.join(' · ')}`, body: `First: ${first.join('; ')}` }
}
