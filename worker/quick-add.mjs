// Quick add: one line sets a new task's title, priority, labels and blockers. Pure.
//   Fix login !high #bug #backend after:build-api tpl:bug
import { workspaceNameFor } from './board-state.mjs'
import { cleanLabels } from './filters.mjs'

const PRIORITY_WORDS = { high: 'high', h: 'high', medium: 'medium', m: 'medium', low: 'low', l: 'low' }

/** Splits a line into `{ title, priority, labels, after, template }`; words it does not know stay in the title. */
export function parseQuickAdd(line) {
  const words = String(line ?? '').trim().split(/\s+/).filter(Boolean)
  const title = []
  let priority = null
  const labels = []
  const after = []
  let template = null
  for (const word of words) {
    const t = /^tpl:(.+)$/i.exec(word)
    if (t) {
      template = t[1]
      continue
    }
    const p = /^!(\w+)$/.exec(word)
    if (p && PRIORITY_WORDS[p[1].toLowerCase()]) {
      priority = PRIORITY_WORDS[p[1].toLowerCase()]
      continue
    }
    if (/^#[\p{L}\p{N}][\p{L}\p{N}_./-]*$/u.test(word)) {
      labels.push(word)
      continue
    }
    const a = /^after:(.+)$/i.exec(word)
    if (a) {
      after.push(a[1])
      continue
    }
    title.push(word)
  }
  return { title: title.join(' '), priority, labels: cleanLabels(labels), after, template }
}

/**
 * Finds the cards `after:` names among `candidates` (`{ id, name }`): an exact match on the card's
 * name as a slug, else the one card whose slug starts with it. Returns the ids and the names that
 * matched no card, or more than one.
 */
export function resolveAfter(names, candidates) {
  const ids = []
  const missing = []
  const slugged = candidates.map((c) => ({ id: c.id, slug: workspaceNameFor(c.name) }))
  for (const name of names) {
    const want = workspaceNameFor(name)
    const exact = slugged.filter((c) => c.slug === want)
    const prefix = exact.length ? exact : slugged.filter((c) => c.slug.startsWith(want))
    if (prefix.length === 1) {
      if (!ids.includes(prefix[0].id)) ids.push(prefix[0].id)
    } else {
      missing.push(name)
    }
  }
  return { ids, missing }
}
