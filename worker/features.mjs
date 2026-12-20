// Multi-repo features: cards (one per repo) grouped under a name and a shared contract, with a
// roll-up of how far the whole group is. Pure; membership is keyed by card id (task id, then
// workspace id once the task starts).
import { belongsTo, columnFor, doneColumn } from './board-state.mjs'
import { HANDOFF_REQUEST } from './handoff.mjs'
import { mergeEligibility } from './merge-rules.mjs'

export const FEATURE_MEMBERS_MIN = 2
export const FEATURE_MEMBERS_MAX = 8
export const CONTRACT_MAX = 4000
export const FEATURES_MAX = 50
export const NAME_MAX = 60

/** Features from storage or input: known boards only, capped text, a card in its first feature only. */
export function cleanFeatures(raw, boardIds) {
  if (!Array.isArray(raw)) return []
  const taken = new Set()
  const out = []
  for (const f of raw) {
    if (!f || typeof f.id !== 'string' || !f.id || !boardIds.has(f.boardId)) continue
    const members = []
    for (const id of Array.isArray(f.members) ? f.members : []) {
      if (typeof id === 'string' && id && id.length <= 200 && !taken.has(id) && !members.includes(id)) members.push(id)
    }
    // MIN and MAX bind only when a feature is created; a member that vanished must not drop the rest.
    if (members.length === 0) continue
    const kept = members.slice(0, FEATURE_MEMBERS_MAX)
    kept.forEach((id) => taken.add(id))
    const after = {}
    for (const [id, deps] of Object.entries(f.after && typeof f.after === 'object' ? f.after : {})) {
      if (!kept.includes(id) || !Array.isArray(deps)) continue
      const clean = [...new Set(deps.filter((d) => kept.includes(d) && d !== id))]
      if (clean.length) after[id] = clean
    }
    out.push({
      id: f.id,
      boardId: f.boardId,
      name: typeof f.name === 'string' ? f.name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) || 'Feature' : 'Feature',
      contract: typeof f.contract === 'string' ? f.contract.slice(0, CONTRACT_MAX) : '',
      members: kept,
      after,
      createdAt: Number(f.createdAt) || Date.now()
    })
    if (out.length >= FEATURES_MAX) break
  }
  return out
}

/** The tasks a new feature starts with: one per project, in the given order. */
export function planFeatureTasks(name, projects) {
  return projects.map((p) => ({ title: `${name} · ${p.name}`, projectId: p.id }))
}

export function featureOf(state, cardId) {
  return (state.features ?? []).find((f) => f.members.includes(cardId)) ?? null
}

/**
 * When a task becomes a workspace, its feature membership follows (like handOverBlocker). The task
 * leaves state.tasks, so its blockedBy is kept here as `after`, limited to members of the feature.
 */
export function handOverFeature(state, taskId, workspaceId, blockedBy = []) {
  const feature = featureOf(state, taskId)
  if (!feature) return
  feature.members = feature.members.map((id) => (id === taskId ? workspaceId : id))
  feature.after = Object.fromEntries(
    Object.entries(feature.after ?? {}).map(([id, deps]) => [id === taskId ? workspaceId : id, deps.map((d) => (d === taskId ? workspaceId : d))])
  )
  const deps = blockedBy.filter((id) => feature.members.includes(id) && id !== workspaceId)
  if (deps.length) feature.after[workspaceId] = deps
}

/** How far a feature is: members on dev, in prod (merged or in Done), and with failing CI. */
export function rollup(state, feature, workspaces) {
  const board = state.boards.find((b) => b.id === feature.boardId)
  const done = board ? doneColumn(board) : null
  let dev = 0
  let prod = 0
  let ci = 0
  for (const id of feature.members) {
    const ws = workspaces.find((w) => w.id === id)
    if (!ws) {
      // A member that has not started is a task; it counts as prod once it sits in Done.
      if (board && state.tasks.find((t) => t.id === id)?.col === done) prod++
      continue
    }
    if (ws.dev?.state === 'on') dev++
    if (ws.pr?.state === 'MERGED' || (board && belongsTo(board, ws) && columnFor(board, ws) === done)) prod++
    if (ws.pr?.state === 'OPEN' && ws.pr.checks === 'failing') ci++
  }
  const n = feature.members.length
  const text = `${feature.name} · dev ${dev}/${n} · prod ${prod}/${n}${ci > 0 ? ` · ${ci} CI failing` : ''}`
  return { n, dev, prod, ci, done: n > 0 && prod === n, text }
}

/**
 * Members ordered so each comes after the members in its blockedBy; ties keep the feature's member
 * order. A member's dependencies come from its task's blockedBy while it is a task, else from
 * feature.after; dependencies outside the feature are ignored.
 */
export function mergeOrder(state, feature) {
  const waitsOn = (id) => (state.tasks.find((t) => t.id === id)?.blockedBy ?? feature.after?.[id] ?? []).filter((b) => feature.members.includes(b))
  const order = []
  const left = [...feature.members]
  while (left.length) {
    const next = left.find((id) => waitsOn(id).every((b) => order.includes(b)))
    if (next === undefined) return { cycle: true }
    order.push(next)
    left.splice(left.indexOf(next), 1)
  }
  return { order }
}

/**
 * One step of Merge all: members already MERGED are done, and the first one that is not is `next`
 * when its request may be merged, else `refused` with the reason. `prs` maps member id to request.
 */
export function planMerge(order, prs) {
  const done = []
  for (const id of order) {
    const pr = prs.get(id) ?? null
    if (pr?.state === 'MERGED') {
      done.push(id)
      continue
    }
    const { ok, reason } = mergeEligibility(pr)
    return ok ? { next: id, refused: null, done } : { next: null, refused: { id, reason }, done }
  }
  return { next: null, refused: null, done }
}

/**
 * The prompt for one repo of a feature: the task's own prompt, then the feature's shared contract
 * (when it has one) and the other repos, so each agent knows what the others are building.
 */
export function featurePrompt(basePrompt, feature, siblings) {
  const contract = feature.contract ? `\n\n## Shared contract (all repos in this feature)\n${feature.contract}` : ''
  const lines = siblings.map((s) => (s.branch ? `- ${s.project} (branch ${s.branch})` : `- ${s.project}`))
  return `${basePrompt}${contract}\n\n## Sibling repos\n${lines.join('\n')}\n\n${HANDOFF_REQUEST}`
}
