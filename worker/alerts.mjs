// What deserves a desktop notification, and what the status bar says. Pure: the worker passes
// in workspaces with their PR or MR and gets back alerts plus the memory for next time.

/**
 * Compares each workspace with how it was last time and returns alerts for changes worth a
 * notification: an agent now needs you, CI started failing, a review was approved, a request
 * was merged. The first time a workspace is seen gives no alert, so starting Orca is quiet.
 * `prefs` switches each kind: { needsYou, ci, review }.
 */
export function diffAlerts(previous, workspaces, prefs) {
  const next = {}
  const alerts = []
  for (const ws of workspaces) {
    const now = {
      state: ws.status?.state ?? null,
      prNumber: ws.pr?.number ?? null,
      label: ws.pr?.label ?? null,
      needsYou: ws.status?.state === 'permission',
      ciFailing: ws.pr?.checks === 'failing',
      approved: ws.pr ? ['Approved', 'Ready to merge'].includes(ws.pr.label) : false,
      merged: ws.pr?.state === 'MERGED',
      pr: ws.pr ? `${ws.pr.kind === 'MR' ? 'MR !' : 'PR #'}${ws.pr.number}` : ''
    }
    next[ws.id] = now
    const was = previous[ws.id]
    if (!was) continue
    if (prefs.needsYou && now.needsYou && !was.needsYou) {
      alerts.push({ title: 'An agent needs you', body: ws.name })
    }
    if (prefs.ci && now.ciFailing && !was.ciFailing) {
      alerts.push({ title: 'CI failing', body: `${ws.name} · ${now.pr}` })
    }
    if (prefs.review && now.approved && !was.approved) {
      alerts.push({ title: 'Approved', body: `${ws.name} · ${now.pr}` })
    }
    if (prefs.review && now.merged && !was.merged) {
      alerts.push({ title: 'Merged', body: `${ws.name} · ${now.pr}` })
    }
  }
  return { alerts, next }
}

/** The status bar item: counts of what needs attention, loudest first. */
export function statusBarFor(workspaces) {
  const needs = workspaces.filter((w) => w.status?.state === 'permission')
  const failing = workspaces.filter((w) => w.pr?.checks === 'failing')
  const working = workspaces.filter((w) => w.status?.state === 'working')
  const parts = []
  if (needs.length) parts.push(`${needs.length} need${needs.length === 1 ? 's' : ''} you`)
  if (failing.length) parts.push(`${failing.length} CI failing`)
  if (!parts.length) parts.push(working.length ? `${working.length} working` : 'All clear')
  const tone = needs.length ? 'warning' : failing.length ? 'danger' : 'neutral'
  const names = [...needs, ...failing].map((w) => w.name)
  const tooltip = names.length
    ? `Click to open ${names[0]}.\n${[...new Set(names)].join('\n')}`
    : 'Workspace Board: nothing needs you.'
  return { text: parts.join(' · '), tone, tooltip }
}

/** The workspace the status bar opens: one that needs you, else one with failing CI. */
export function workspaceToOpen(workspaces) {
  return workspaces.find((w) => w.status?.state === 'permission') ?? workspaces.find((w) => w.pr?.checks === 'failing') ?? null
}
