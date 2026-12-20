// Features across repos: the strip above the columns (one chip per feature, filter and actions)
// and the dialogs for a new or edited feature, Start all and Merge all.
import { $, el, request, showError, store, START_TIMEOUT_MS, ui } from './ui.js'
import { closable } from './overlay.js'
import { CONTRACT_MAX, FEATURE_MEMBERS_MAX, FEATURE_MEMBERS_MIN, NAME_MAX, mergeOrder } from '../worker/features.mjs'

// The feature whose cards the board shows now; null shows every card.
let filterId = null
const MERGE_TIMEOUT_MS = 120000

/** The ids of the cards of the feature being filtered on, or null when the board is not filtered by one. */
export function featureFilter() {
  const feature = ui.data?.features?.find((f) => f.id === filterId)
  return feature ? new Set(feature.members) : null
}
export function clearFeatureFilter() { filterId = null }

const featuresOf = (b) => (ui.data.features ?? []).filter((f) => f.boardId === b.id)
const smallButton = (text, onclick) => {
  const button = el('button', null, text)
  button.type = 'button'
  button.onclick = onclick
  return button
}

export function renderFeatureStrip(b) {
  const strip = $('features')
  strip.textContent = ''
  const features = featuresOf(b)
  strip.hidden = !features.length
  if (filterId && !features.some((f) => f.id === filterId)) filterId = null
  for (const f of features) {
    const chip = el('div', 'feature-chip')
    const filter = el('button', 'feature-filter', f.rollup.done ? `✓ ${f.rollup.text}` : f.rollup.text)
    filter.type = 'button'
    filter.setAttribute('aria-pressed', String(f.id === filterId))
    filter.title = 'Show only the cards of this feature'
    filter.onclick = () => { filterId = filterId === f.id ? null : f.id; ui.render() }
    const menu = el('details', 'feature-menu')
    menu.append(el('summary', null, '⋯'))
    const actions = el('div', 'feature-actions')
    const run = (open) => () => { menu.open = false; open(f) }
    actions.append(
      smallButton('Start all', run(openStartAll)),
      smallButton('Merge all', run(openMergeAll)),
      smallButton('Edit', run(openEdit)),
      smallButton('Delete', run(openDelete))
    )
    menu.append(actions)
    chip.append(filter, menu)
    strip.append(chip)
  }
}

// New feature and Edit feature share one form; Edit has no project choice.
let editing = null // the feature being edited, or null when creating
const projectBoxes = []
const closeForm = () => { $('featureDialog').hidden = true; editing = null }
function refreshCreate() {
  const picked = projectBoxes.filter((box) => box.checked).length
  const okProjects = editing || (picked >= FEATURE_MEMBERS_MIN && picked <= FEATURE_MEMBERS_MAX)
  $('ftProjectCount').textContent = `${picked} picked (${FEATURE_MEMBERS_MIN} to ${FEATURE_MEMBERS_MAX})`
  $('ftGo').disabled = !okProjects || !$('ftName').value.trim()
}
export async function openNewFeature() {
  editing = null
  $('ftTitle').textContent = 'New feature'
  $('ftName').value = ''
  $('ftContract').value = ''
  $('ftGo').textContent = 'Create'
  $('ftProjectsBox').hidden = false
  $('featureDialog').hidden = false
  projectBoxes.length = 0
  const list = $('ftProjects')
  list.textContent = ''
  list.append(el('span', 'muted', 'Loading projects…'))
  refreshCreate()
  $('ftName').focus()
  try {
    const { projects } = await request('projects.list')
    list.textContent = ''
    if (!projects.length) list.append(el('span', 'muted', 'No Git projects in Orca yet'))
    for (const p of projects) {
      const label = el('label')
      const box = el('input')
      box.type = 'checkbox'
      box.value = p.id
      box.onchange = refreshCreate
      projectBoxes.push(box)
      label.append(box, el('span', null, p.hostId && p.hostId !== 'local' ? `${p.name} (${p.hostId})` : p.name))
      list.append(label)
    }
  } catch (error) {
    list.textContent = ''
    list.append(el('span', 'muted', 'Could not load projects'))
    showError(error)
  }
}
function openEdit(f) {
  editing = f
  $('ftTitle').textContent = 'Edit feature'
  $('ftName').value = f.name
  $('ftContract').value = f.contract ?? ''
  $('ftGo').textContent = 'Save'
  $('ftProjectsBox').hidden = true
  $('featureDialog').hidden = false
  refreshCreate()
  $('ftName').focus()
}
$('ftName').maxLength = NAME_MAX
$('ftContract').maxLength = CONTRACT_MAX
$('ftName').oninput = refreshCreate
$('ftCancel').onclick = closeForm
$('ftClose').onclick = closeForm
closable('featureDialog', closeForm)
$('featureForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  if ($('ftGo').disabled) return
  const go = $('ftGo')
  const label = go.textContent
  go.disabled = true
  go.textContent = editing ? 'Saving…' : 'Creating…'
  try {
    if (editing) await request('feature.update', { featureId: editing.id, name: $('ftName').value, contract: $('ftContract').value })
    else await request('feature.create', { boardId: ui.boardId, name: $('ftName').value, contract: $('ftContract').value, projectIds: projectBoxes.filter((box) => box.checked).map((box) => box.value) })
    closeForm()
    showError(null)
    await ui.load()
  } catch (error) {
    showError(error)
  } finally {
    go.textContent = label
    refreshCreate()
  }
})

// Start all and Merge all share one dialog: a picker, what will happen, then the result.
let running = null // { mode: 'start' | 'merge', feature }
const closeRun = () => { $('featureRunDialog').hidden = true; running = null }
// Copies the choices of another dialog's picker, so the lists are kept in one place.
function fillPicker(select, from, value) {
  select.textContent = ''
  for (const option of $(from).options) select.append(new Option(option.textContent, option.value))
  select.value = value
}
function openRun(mode, f) {
  running = { mode, feature: f }
  $('rTitle').textContent = `${mode === 'start' ? 'Start all' : 'Merge all'}: ${f.name}`
  $('rResult').textContent = ''
  $('rResult').hidden = true
  $('rCancel').textContent = 'Cancel'
  $('rGo').hidden = false
  $('rGo').textContent = mode === 'start' ? 'Start all' : 'Merge all'
  $('rAgentBox').hidden = mode !== 'start'
  $('rMethodBox').hidden = mode !== 'merge'
  $('rOrder').hidden = mode !== 'merge'
  $('rOrder').textContent = ''
  $('rWhat').textContent = ''
  $('rGo').disabled = false
  if (mode === 'start') {
    const board = ui.data.boards.find((b) => b.id === f.boardId)
    fillPicker($('rAgent'), 'sAgent', board?.defaultAgent || store.get('startAgent') || 'claude')
    $('rWhat').textContent = 'Starts every repo that is still a task, one workspace and agent each. A repo that waits on another one in this feature is skipped until that one is done.'
    $('rAgent').focus()
  } else {
    fillPicker($('rMethod'), 'mMethod', store.get('mergeMethod') || 'squash')
    const { order, cycle } = mergeOrder(ui.data, f)
    if (cycle) {
      $('rWhat').textContent = 'These repos wait on each other in a circle, so there is no order to merge in.'
      $('rGo').disabled = true
    } else {
      $('rWhat').textContent = 'Merges these requests into each repo\'s default branch, in this order. Each one is read again right before its turn, and the first one that cannot merge stops the rest.'
      for (const id of order) $('rOrder').append(el('li', null, orderLine(id)))
    }
    $('rMethod').focus()
  }
  $('featureRunDialog').hidden = false
}
function orderLine(id) {
  const ws = ui.data.workspaces.find((w) => w.id === id)
  const task = ui.data.tasks.find((t) => t.id === id)
  if (!ws) return `${task?.title ?? id} · not started`
  const where = ws.project || ws.name
  return ws.pr ? `${ws.pr.kind === 'MR' ? 'MR !' : 'PR #'}${ws.pr.number} · ${where}` : `${where} · no request yet`
}
const openStartAll = (f) => openRun('start', f)
const openMergeAll = (f) => openRun('merge', f)
function showResult(lines) {
  const box = $('rResult')
  box.textContent = ''
  for (const line of lines) box.append(el('div', null, line))
  box.hidden = false
  $('rGo').hidden = true
  $('rCancel').textContent = 'Close'
}
$('rCancel').onclick = closeRun
$('rClose').onclick = closeRun
closable('featureRunDialog', closeRun)
$('featureRunForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (!running || $('rGo').hidden || $('rGo').disabled) return
  const { mode, feature } = running
  const go = $('rGo')
  go.disabled = true
  go.textContent = mode === 'start' ? 'Starting…' : 'Merging…'
  try {
    if (mode === 'start') {
      store.set('startAgent', $('rAgent').value)
      const { started, skipped } = await request('feature.start', { featureId: feature.id, agent: $('rAgent').value }, START_TIMEOUT_MS * FEATURE_MEMBERS_MAX)
      showResult([
        `Started ${started.length}${started.length ? `: ${started.join(', ')}` : ''}`,
        ...skipped.map((s) => `Skipped ${s.name}: ${s.reason}`)
      ])
    } else {
      store.set('mergeMethod', $('rMethod').value)
      const { merged, stopped } = await request('feature.mergeAll', { featureId: feature.id, method: $('rMethod').value }, MERGE_TIMEOUT_MS * FEATURE_MEMBERS_MAX)
      showResult([
        `Merged ${merged.length}${merged.length ? `: ${merged.join(', ')}` : ''}`,
        ...(stopped ? [`Stopped at ${stopped.name}: ${stopped.reason}`] : [])
      ])
    }
    showError(null)
    await ui.load()
  } catch (error) {
    go.disabled = false
    go.textContent = mode === 'start' ? 'Start all' : 'Merge all'
    showError(error)
  }
})

// Delete asks first and says what stays.
let deleting = null
const closeDelete = () => { $('featureDeleteDialog').hidden = true; deleting = null }
function openDelete(f) {
  deleting = f
  $('dWhat').textContent = `Delete the feature "${f.name}"? Its cards stay on the board; only the grouping and the shared contract go.`
  $('featureDeleteDialog').hidden = false
  $('dCancel').focus()
}
$('dCancel').onclick = closeDelete
$('dClose').onclick = closeDelete
closable('featureDeleteDialog', closeDelete)
$('featureDeleteForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (!deleting) return
  const id = deleting.id
  closeDelete()
  try {
    await request('feature.delete', { featureId: id })
    showError(null)
    await ui.load()
  } catch (error) {
    showError(error)
  }
})
