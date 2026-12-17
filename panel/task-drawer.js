// The task details drawer: title, description, acceptance criteria and a checklist.
import { CHECKLIST_MAX, readiness } from '../worker/task-details.mjs'

const $ = (id) => document.getElementById(id)

let current = null // { task, checklist, onSave }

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
  drawReadiness()
}

function drawReadiness() {
  const { ready, missing } = readiness({ description: $('tDescription').value, criteria: $('tCriteria').value })
  $('tReady').textContent = ready ? 'Ready for an agent.' : `Not ready for an agent yet: add ${missing.join(' and ')}.`
}

function close() {
  $('taskDialog').hidden = true
  current = null
}

/** Opens the drawer for `task`; `onSave(fields)` stores the edit and returns a promise. */
export function openTaskDrawer(task, onSave) {
  current = { task, checklist: (task.checklist ?? []).map((c) => ({ ...c })), onSave }
  $('tTitle').value = task.title
  $('tDescription').value = task.description ?? ''
  $('tCriteria').value = task.criteria ?? ''
  $('tPriority').value = task.priority ?? 'medium'
  $('tNewStep').value = ''
  drawChecklist()
  $('taskDialog').hidden = false
  $('tDescription').focus()
}

export function isTaskDrawerOpen() {
  return !$('taskDialog').hidden
}

$('tDescription').addEventListener('input', drawReadiness)
$('tCriteria').addEventListener('input', drawReadiness)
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
$('taskDialog').addEventListener('keydown', (e) => { if (e.key === 'Escape') close() })
$('taskForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (!current) return
  await current.onSave({
    taskId: current.task.id,
    title: $('tTitle').value,
    description: $('tDescription').value,
    criteria: $('tCriteria').value,
    checklist: current.checklist,
    priority: $('tPriority').value
  })
  close()
})
