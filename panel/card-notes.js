// Notes and a due date on any card, drawn into a drawer section. Shared by the workspace drawer
// and the task editor.
import { ago, el } from './ui.js'
import { MAX_NOTES, NOTE_MAX, dueStatus } from '../worker/card-meta.mjs'

/** The due badge for a card, or null when it has no due date. */
export function dueBadge(due) {
  const st = dueStatus(due)
  if (!st) return null
  const badge = el('span', `due ${st.state}`, st.label)
  badge.title = `Due ${due}`
  return badge
}

/**
 * Draws notes for `cardId` into `box`. `notes`: `[{ id, text, at }]`. `deps`: request(name, input),
 * fail(error), refresh() after a change.
 */
export function drawNotes(box, cardId, notes, deps) {
  box.textContent = ''
  const list = el('ul', 'notes')
  if (!notes.length) list.append(el('li', 'muted', 'No notes yet.'))
  for (const n of notes) {
    const li = el('li')
    li.append(el('span', 'note-text', n.text), el('span', 'when', ago(n.at)))
    const del = el('button', null, 'Delete')
    del.type = 'button'
    del.setAttribute('aria-label', `Delete note: ${n.text.slice(0, 40)}`)
    del.onclick = async () => {
      try { await deps.request('card.noteDelete', { cardId, noteId: n.id }); await deps.refresh() } catch (error) { deps.fail(error) }
    }
    li.append(del)
    list.append(li)
  }
  const input = el('textarea')
  input.rows = 2
  input.maxLength = NOTE_MAX
  input.placeholder = notes.length >= MAX_NOTES ? `At most ${MAX_NOTES} notes; the oldest is dropped` : 'Add a note, then Ctrl+Enter or Add'
  input.setAttribute('aria-label', 'New note')
  const add = el('button', null, 'Add note')
  add.type = 'button'
  const save = async () => {
    const text = input.value.trim()
    if (!text) return
    add.disabled = true
    try {
      await deps.request('card.note', { cardId, text })
      input.value = ''
      await deps.refresh()
    } catch (error) {
      deps.fail(error)
    } finally {
      add.disabled = false
    }
  }
  add.onclick = () => { void save() }
  input.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void save() } }
  box.append(list, input, add)
}
