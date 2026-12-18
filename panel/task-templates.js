// The Templates part of the task editor: fill the task from a saved template, save its details
// as one, or delete one. Templates are shared by all boards.
import { $, request, showError, ui } from './ui.js'
import { currentDetails, fillFromTemplate } from './task-drawer.js'

const NOTE = $('tTplNote').innerHTML
const templates = () => ui.data?.templates ?? []

/** Redraws the picker from the latest board data; called whenever the task editor opens. */
export function drawTemplatePicker() {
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
  $('tTplNote').textContent = `Filled from "${template.name}". Save keeps it on this task.`
}

$('tTplSave').onclick = async () => {
  const name = $('tTplName').value.trim()
  if (!name) { $('tTplName').focus(); return }
  try {
    const { replaced } = await request('template.save', { template: { name, ...currentDetails() } })
    await ui.load()
    $('tTplNote').textContent = replaced ? `Updated the template "${name}".` : `Saved the template "${name}". Use it with tpl:${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')} in quick add.`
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
