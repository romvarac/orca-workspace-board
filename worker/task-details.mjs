// What a task card holds beyond its title, whether it is ready for an agent, and the prompt an
// agent gets from it. Pure, so the panel and the worker share it.
import { HANDOFF_REQUEST } from './handoff.mjs'

const DESCRIPTION_MAX = 8000
const CRITERIA_MAX = 4000
const CHECK_TEXT_MAX = 200
export const CHECKLIST_MAX = 30
const TEMPLATE_MAX = 4000

export const DEFAULT_PROMPT_TEMPLATE = [
  'Task: {title}',
  '',
  '{description}',
  '',
  'Done when:',
  '{criteria}',
  '',
  'Steps to follow:',
  '{checklist}',
  '',
  'Work in this workspace, run the tests, then commit and open a pull request.'
].join('\n')

/** Multi-line text: keeps line breaks, trims, caps its length. */
function cleanBlock(value, max) {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim().slice(0, max) : ''
}

export function cleanChecklist(items) {
  if (!Array.isArray(items)) return []
  return items
    .map((item) => ({
      text: typeof item?.text === 'string' ? item.text.replace(/\s+/g, ' ').trim().slice(0, CHECK_TEXT_MAX) : '',
      done: item?.done === true
    }))
    .filter((item) => item.text)
    .slice(0, CHECKLIST_MAX)
}

export const PRIORITIES = ['high', 'medium', 'low']
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 }

/** Sort key: higher priority first; a task without one counts as medium. */
export const priorityRank = (task) => PRIORITY_RANK[task?.priority] ?? PRIORITY_RANK.medium

/** Tasks in the order they should be done: priority, then oldest first. */
export function byPriority(a, b) {
  return priorityRank(a) - priorityRank(b) || a.createdAt - b.createdAt
}

/** The detail fields of a task, from storage or panel input. */
export function cleanTaskDetails(input) {
  return {
    description: cleanBlock(input?.description, DESCRIPTION_MAX),
    criteria: cleanBlock(input?.criteria, CRITERIA_MAX),
    checklist: cleanChecklist(input?.checklist),
    priority: PRIORITIES.includes(input?.priority) ? input.priority : 'medium'
  }
}

export function cleanTemplate(value) {
  const text = cleanBlock(value, TEMPLATE_MAX)
  return text || DEFAULT_PROMPT_TEMPLATE
}

/** A task is ready for an agent when it says what to do and how to tell it is done. */
export function readiness(task) {
  const missing = []
  if (!task?.description?.trim()) missing.push('description')
  if (!task?.criteria?.trim()) missing.push('acceptance criteria')
  return { ready: missing.length === 0, missing }
}

/**
 * The agent's prompt: the board's template with {title}, {description}, {criteria} and
 * {checklist} filled in. A line whose placeholder is empty, and the heading line just above it
 * when that heading ends in a colon, is dropped, so no empty sections reach the agent. The
 * handoff request goes last; Start all turns it off here and adds it after the feature's sections.
 */
export function fillPrompt(template, task, { handoff = true } = {}) {
  const values = {
    title: task?.title ?? '',
    description: task?.description ?? '',
    criteria: task?.criteria ?? '',
    checklist: (task?.checklist ?? []).map((c) => `- [${c.done ? 'x' : ' '}] ${c.text}`).join('\n')
  }
  const out = []
  for (const line of cleanTemplate(template).split('\n')) {
    const names = [...line.matchAll(/\{(title|description|criteria|checklist)\}/g)].map((m) => m[1])
    if (names.length && names.every((n) => !values[n].trim())) {
      if (out.length && /:\s*$/.test(out.at(-1))) out.pop()
      continue
    }
    out.push(line.replace(/\{(title|description|criteria|checklist)\}/g, (_, n) => values[n]))
  }
  const prompt = out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return handoff ? `${prompt}\n\n${HANDOFF_REQUEST}` : prompt
}
