// Task templates: saved skeletons (description, criteria, checklist, priority, labels) a new task
// can start from, shared by all boards. Pure.
import { cleanTaskDetails } from './task-details.mjs'
import { cleanLabels } from './filters.mjs'

export const MAX_TEMPLATES = 30
const NAME_MAX = 40

const slug = (text) => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')

/** A cleaned template, or null when it has no name. Checklist steps start undone. */
export function makeTemplate(input, id) {
  const name = String(input?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
  if (!name || typeof id !== 'string') return null
  const details = cleanTaskDetails(input)
  return {
    id,
    name,
    description: details.description,
    criteria: details.criteria,
    checklist: details.checklist.map((c) => ({ text: c.text, done: false })),
    priority: details.priority,
    labels: cleanLabels(input?.labels),
    repeat: cleanRepeat(input?.repeat),
    // The board a repeating template adds its task to, and the last day it did.
    repeatBoardId: typeof input?.repeatBoardId === 'string' ? input.repeatBoardId.slice(0, 100) : '',
    lastRun: typeof input?.lastRun === 'string' ? input.lastRun.slice(0, 10) : ''
  }
}

/** `{ kind: 'weekly', day: 0–6 (Sunday first) }`, `{ kind: 'monthly', date: 1–28 }`, or null. */
export function cleanRepeat(raw) {
  if (raw?.kind === 'weekly' && Number.isInteger(raw.day) && raw.day >= 0 && raw.day <= 6) return { kind: 'weekly', day: raw.day }
  if (raw?.kind === 'monthly' && Number.isInteger(raw.date) && raw.date >= 1 && raw.date <= 28) return { kind: 'monthly', date: raw.date }
  return null
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** "every Monday" or "on day 1 of each month". */
export function describeRepeat(repeat) {
  if (repeat?.kind === 'weekly') return `every ${DAYS[repeat.day]}`
  if (repeat?.kind === 'monthly') return `on day ${repeat.date} of each month`
  return 'never'
}

/**
 * The repeating templates that should add their task today: today matches the repeat, the task
 * was not added today already, and the board still exists. Only on the day itself: a day Orca
 * was not open is skipped, not caught up later. `today` is a local day such as 2026-12-21.
 */
export function dueRepeats(templates, boards, now, today) {
  const date = new Date(now)
  return templates.filter((t) => {
    if (!t.repeat || t.lastRun === today || !boards.some((b) => b.id === t.repeatBoardId)) return false
    return t.repeat.kind === 'weekly' ? date.getDay() === t.repeat.day : date.getDate() === t.repeat.date
  })
}

export function cleanTemplates(raw) {
  if (!Array.isArray(raw)) return []
  return raw.map((t) => makeTemplate(t, t?.id)).filter(Boolean).slice(0, MAX_TEMPLATES)
}

/** The template `tpl:word` names: same name as a slug, else the only one whose slug starts with it. */
export function findTemplate(templates, word) {
  const want = slug(word)
  if (!want) return null
  const exact = templates.filter((t) => slug(t.name) === want)
  const match = exact.length ? exact : templates.filter((t) => slug(t.name).startsWith(want))
  return match.length === 1 ? match[0] : null
}

/** A new task's details from a template; a priority or labels given with the task win or add on. */
export function applyTemplate(template, { priority, labels } = {}) {
  return {
    description: template.description,
    criteria: template.criteria,
    checklist: template.checklist.map((c) => ({ ...c })),
    priority: priority ?? template.priority,
    labels: cleanLabels([...template.labels, ...(labels ?? [])])
  }
}
