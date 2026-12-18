// The Templates part of the task editor: fill the task from a saved template, save its details
// as one, or delete one. Templates are shared by all boards.
import { $, request, showError, ui } from './ui.js'
import { currentDetails, fillFromTemplate } from './task-drawer.js'
import { describeRepeat } from '../worker/templates.mjs'

const NOTE = $('tTplNote').innerHTML
const templates = () => ui.data?.templates ?? []

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

// Repeat choices: never, each weekday (Monday first), or a day of the month up to the 28th.
function drawRepeatChoices() {
  const select = $('tTplRepeat')
  select.textContent = ''
  select.append(new Option('Never (no repeat)', ''))
  for (const day of [1, 2, 3, 4, 5, 6, 0]) select.append(new Option(`Every ${DAY_NAMES[day]}`, `weekly:${day}`))
  for (let date = 1; date <= 28; date++) select.append(new Option(`On day ${date} of each month`, `monthly:${date}`))
}

const repeatValue = (repeat) => (repeat?.kind === 'weekly' ? `weekly:${repeat.day}` : repeat?.kind === 'monthly' ? `monthly:${repeat.date}` : '')

function chosenRepeat() {
  const [kind, n] = $('tTplRepeat').value.split(':')
  if (kind === 'weekly') return { kind, day: Number(n) }
  if (kind === 'monthly') return { kind, date: Number(n) }
  return null
}

/** Redraws the picker from the latest board data; called whenever the task editor opens. */
export function drawTemplatePicker() {
  drawRepeatChoices()
  const pick = $('tTplPick')
  pick.textContent = ''
  pick.append(new Option(templates().length ? 'Fill from a template…' : 'No templates yet', ''))
  for (const t of templates()) pick.append(new Option(t.name, t.id))
  pick.disabled = !templates().length
  $('tTplDelete').hidden = true
  $('tTplName').value = ''
  $('tTplNote').innerHTML = NOTE
}

$('tTplPick').onchange = () => {
  const template = templates().find((t) => t.id === $('tTplPick').value)
  $('tTplDelete').hidden = !template
  if (!template) return
  fillFromTemplate(template)
  $('tTplName').value = template.name
  $('tTplRepeat').value = repeatValue(template.repeat)
  $('tTplNote').textContent = `Filled from "${template.name}". Save keeps it on this task.`
}

$('tTplSave').onclick = async () => {
  const name = $('tTplName').value.trim()
  if (!name) { $('tTplName').focus(); return }
  try {
    const repeat = chosenRepeat()
    const { replaced } = await request('template.save', { template: { name, ...currentDetails(), repeat, repeatBoardId: repeat ? ui.boardId : '' } })
    await ui.load()
    const repeats = repeat ? ` It adds a task named "${name}" to this board ${describeRepeat(repeat)}, when Orca is open that day.` : ''
    $('tTplNote').textContent = (replaced ? `Updated the template "${name}".` : `Saved the template "${name}". Use it with tpl:${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')} in quick add.`) + repeats
    const keep = $('tTplNote').textContent
    drawTemplatePicker()
    $('tTplNote').textContent = keep
  } catch (error) {
    showError(error)
  }
}

$('tTplDelete').onclick = async () => {
  const template = templates().find((t) => t.id === $('tTplPick').value)
  if (!template) return
  try {
    await request('template.delete', { templateId: template.id })
    await ui.load()
    drawTemplatePicker()
    $('tTplNote').textContent = `Deleted the template "${template.name}". The task keeps what was filled in.`
  } catch (error) {
    showError(error)
  }
}
