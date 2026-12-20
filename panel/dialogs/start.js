// Start a task: the dialog that creates a workspace and starts an agent on the task.
import { $, request, showError, store, START_TIMEOUT_MS, ui } from '../ui.js'
import { closable } from '../overlay.js'
import { workspaceNameFor } from '../../worker/board-state.mjs'
import { fillPrompt, readiness } from '../../worker/task-details.mjs'
import { openBlockers } from '../../worker/dependencies.mjs'
import { featurePrompt } from '../../worker/features.mjs'

// A feature member's prompt also carries the shared contract and the other repos, as Start all
// gives it. Each sibling is named by its project (and branch once it is a workspace).
function memberPrompt(b, t, feature, projects) {
  if (!feature) return fillPrompt(b.promptTemplate, t)
  const base = fillPrompt(b.promptTemplate, t, { handoff: false })
  const siblings = feature.members.filter((id) => id !== t.id).map((id) => {
    const ws = ui.data.workspaces.find((w) => w.id === id)
    if (ws) return { project: ws.project ?? id, branch: ws.branch ?? null }
    const task = ui.data.tasks.find((x) => x.id === id)
    return { project: projects.find((p) => p.id === task?.projectId)?.name ?? task?.title ?? id, branch: null }
  })
  return featurePrompt(base, feature, siblings)
}

// Start a task: a new workspace with an agent working on the task.
let starting = null
export async function openStart(b, t) {
  starting = { boardId: b.id, taskId: t.id }
  $('startTask').textContent = t.title
  $('sName').value = workspaceNameFor(t.title)
  const feature = (ui.data.features ?? []).find((f) => f.members.includes(t.id)) ?? null
  $('sPrompt').value = memberPrompt(b, t, feature, [])
  const { ready, missing } = readiness(t)
  const waiting = openBlockers(ui.data, t, ui.data.workspaces)
  const reasons = [
    ...(b.requireReady && !ready ? [`Not ready: add ${missing.join(' and ')} in Details first.`] : []),
    ...(waiting.length ? [`Blocked by ${waiting.map((w) => w.name).join(', ')}: finish ${waiting.length === 1 ? 'it' : 'them'} first.`] : [])
  ]
  $('sNotReady').hidden = !reasons.length
  $('sNotReady').textContent = reasons.join(' ')
  $('sGo').disabled = reasons.length > 0
  const agent = b.defaultAgent || store.get('startAgent')
  if (agent) $('sAgent').value = agent
  $('sOpen').checked = b.defaultOpen === true
  const sel = $('sProject')
  sel.textContent = ''
  sel.append(new Option('Loading projects…', ''))
  $('startDialog').hidden = false
  $('sProject').focus()
  try {
    const { projects } = await request('projects.list')
    // Now the siblings can be named by project, unless the prompt was already edited.
    if (feature && $('sPrompt').value === memberPrompt(b, t, feature, [])) $('sPrompt').value = memberPrompt(b, t, feature, projects)
    sel.textContent = ''
    if (!projects.length) sel.append(new Option('No Git projects in Orca yet', ''))
    for (const p of projects) sel.append(new Option(p.hostId && p.hostId !== 'local' ? `${p.name} (${p.hostId})` : p.name, p.id))
    const preferred = t.projectId || b.defaultProjectId || store.get('startProject')
    if (projects.some((p) => p.id === preferred)) sel.value = preferred
  } catch (error) {
    sel.textContent = ''
    sel.append(new Option('Could not load projects', ''))
    showError(error)
  }
}
const closeStart = () => { $('startDialog').hidden = true; starting = null }
$('sCancel').onclick = closeStart
$('sClose').onclick = closeStart
closable('startDialog', closeStart)
$('startForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (!starting || !$('sProject').value) return
  const go = $('sGo')
  go.disabled = true
  go.textContent = 'Starting…'
  store.set('startAgent', $('sAgent').value)
  store.set('startProject', $('sProject').value)
  try {
    await request('task.start', {
      ...starting,
      projectId: $('sProject').value,
      agent: $('sAgent').value,
      name: $('sName').value,
      prompt: $('sPrompt').value,
      open: $('sOpen').checked
    }, START_TIMEOUT_MS)
    closeStart()
    showError(null)
    await ui.load()
  } catch (error) {
    showError(error)
  } finally {
    go.disabled = false
    go.textContent = 'Start'
  }
})
