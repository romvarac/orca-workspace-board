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
    labels: cleanLabels(input?.labels)
  }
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
