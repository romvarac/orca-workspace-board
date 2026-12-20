// The task details drawer: title, description, acceptance criteria and a checklist.
import { CHECKLIST_MAX, readiness } from '../worker/task-details.mjs'
import { readyCheck } from '../worker/ready-check.mjs'
import { drawNotes } from './card-notes.js'
import { closable } from './overlay.js'
import { el } from './ui.js'

const $ = (id) => document.getElementById(id)

let current = null // { task, checklist, blockedBy, candidates, onSave, notesDeps }

function drawChecklist() {
  const list = $('tChecklist')
  list.textContent = ''
  current.checklist.forEach((item, i) => {
    const li = document.createElement('li')
    if (item.done) li.className = 'done'
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = item.done
    box.setAttribute('aria-label', `Done: ${item.text}`)
    box.onchange = () => { item.done = box.checked; drawChecklist() }
    const text = document.createElement('span')
    text.textContent = item.text
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = 'Remove'
    remove.setAttribute('aria-label', `Remove step: ${item.text}`)
    remove.onclick = () => { current.checklist.splice(i, 1); drawChecklist() }
    li.append(box, text, remove)
    list.append(li)
  })
  $('tNewStep').disabled = current.checklist.length >= CHECKLIST_MAX
  const open = current.checklist.filter((c) => !c.done).length
  $('tSplit').disabled = open === 0 || !current.notesDeps
  $('tSplit').textContent = open ? `Split ${open} open ${open === 1 ? 'step' : 'steps'} into tasks` : 'Split open steps into tasks'
  drawReadiness()
}

function drawReadiness() {
  const { ready, missing } = readiness({ description: $('tDescription').value, criteria: $('tCriteria').value })
  $('tReady').textContent = ready ? 'Ready for an agent.' : `Not ready for an agent yet: add ${missing.join(' and ')}.`
  drawReadyCheck()
}

// Advice only: it never blocks Save or Start. Redrawn on open and on every edit.
function drawReadyCheck() {
  const { ok, notes } = readyCheck({
    title: $('tTitle').value,
    description: $('tDescription').value,
    criteria: $('tCriteria').value,
    checklist: current.checklist
  })
  const box = $('tReadyCheck')
  box.textContent = ''
  if (ok) {
    box.append(el('p', 'muted', 'Looks ready.'))
    return
  }
  const list = el('ul', 'muted')
  for (const note of notes) list.append(el('li', null, note.text))
  box.append(list)
}

function formFields() {
  return {
    taskId: current.task.id,
    title: $('tTitle').value,
    description: $('tDescription').value,
    criteria: $('tCriteria').value,
    checklist: current.checklist,
    priority: $('tPriority').value,
    labels: $('tLabels').value,
    due: $('tDue').value,
    blockedBy: current.blockedBy
  }
}

function close() {
  $('taskDialog').hidden = true
  current = null
}

function drawBlockers() {
  const list = $('tBlockers')
  list.textContent = ''
  if (!current.candidates.length) {
    const li = document.createElement('li')
    li.className = 'muted'
    li.textContent = 'No other cards on this board.'
    list.append(li)
  }
  for (const c of current.candidates) {
    const li = document.createElement('li')
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = current.blockedBy.includes(c.id)
    box.setAttribute('aria-label', `Blocked by ${c.name}`)
    box.onchange = () => {
      current.blockedBy = box.checked ? [...current.blockedBy, c.id] : current.blockedBy.filter((id) => id !== c.id)
    }
    const text = document.createElement('span')
    text.textContent = `${c.kind === 'task' ? 'Task' : 'Workspace'}: ${c.name}`
    li.append(box, text)
    list.append(li)
  }
}

/**
 * Opens the drawer for `task`; `onSave(fields)` stores the edit and returns a promise.
 * `candidates` are the other cards of its board it may wait on: `{ id, name, kind }`.
 * `notesDeps`: request, fail, latestNotes(taskId) after a reload (for the notes section), and
 * reload() for after a split.
 */
export function openTaskDrawer(task, onSave, candidates = [], notesDeps = null) {
  current = { task, checklist: (task.checklist ?? []).map((c) => ({ ...c })), blockedBy: [...(task.blockedBy ?? [])], candidates, onSave, notesDeps }
  $('tDue').value = task.due ?? ''
  drawTaskNotes(task.notes ?? [])
  $('tTitle').value = task.title
  $('tDescription').value = task.description ?? ''
  $('tCriteria').value = task.criteria ?? ''
  $('tPriority').value = task.priority ?? 'medium'
  $('tLabels').value = (task.labels ?? []).join(', ')
  $('tNewStep').value = ''
  drawChecklist()
  drawBlockers()
  $('taskDialog').hidden = false
  $('tDescription').focus()
}

/** The editor's current details, as a template would keep them. */
export function currentDetails() {
  return {
    description: $('tDescription').value,
    criteria: $('tCriteria').value,
    checklist: current?.checklist ?? [],
    priority: $('tPriority').value,
    labels: $('tLabels').value
  }
}

/** Puts a template's details into the open editor (saved only with Save). */
export function fillFromTemplate(template) {
  if (!current) return
  $('tDescription').value = template.description
  $('tCriteria').value = template.criteria
  $('tPriority').value = template.priority
  $('tLabels').value = template.labels.join(', ')
  current.checklist = template.checklist.map((c) => ({ ...c }))
  drawChecklist()
}

// Split: saves the editor first (so nothing typed is lost), then turns each open step into a
// task in the first column, and closes.
async function splitSteps() {
  if (!current?.notesDeps) return
  if (!current.checklist.some((c) => !c.done)) return
  const deps = current.notesDeps
  const taskId = current.task.id
  const chain = $('tSplitChain').checked
  $('tSplit').disabled = true
  try {
    // onSave shows its own error and answers false; then nothing is split.
    if ((await current.onSave(formFields())) === false) {
      if (current) $('tSplit').disabled = false
      return
    }
    await deps.request('task.split', { taskId, chain })
    close()
    await deps.reload()
  } catch (error) {
    deps.fail(error)
    if (current) $('tSplit').disabled = false
  }
}

// Notes save at once (they are not part of Save): redraw them from the reloaded board.
function drawTaskNotes(notes) {
  const deps = current?.notesDeps
  if (!deps) return
  const taskId = current.task.id
  drawNotes($('tNotes'), taskId, notes, {
    request: deps.request,
    fail: deps.fail,
    refresh: async () => { if (current?.task.id === taskId) drawTaskNotes(await deps.latestNotes(taskId)) }
  })
}

export function isTaskDrawerOpen() {
  return !$('taskDialog').hidden
}

$('tDescription').addEventListener('input', drawReadiness)
$('tCriteria').addEventListener('input', drawReadiness)
$('tTitle').addEventListener('input', drawReadiness)
$('tNewStep').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return
  e.preventDefault()
  const text = $('tNewStep').value.trim()
  if (!text || !current) return
  current.checklist.push({ text, done: false })
  $('tNewStep').value = ''
  drawChecklist()
})
$('tCancel').onclick = close
$('tSplit').onclick = () => { void splitSteps() }
$('tClose').onclick = close
closable('taskDialog', close)
$('taskForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (!current) return
  await current.onSave(formFields())
  close()
})
