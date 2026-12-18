// The Undo bar: after a move or a delete, "Moved X to Done · Undo" for a few seconds.
import { $ } from './ui.js'

const SHOW_MS = 8000
let pending = null // { undo, timer }

function hide() {
  if (pending) clearTimeout(pending.timer)
  pending = null
  $('toast').hidden = true
}

/** Shows `text` with an Undo button that runs `undo` (once) until the next action or a timeout. */
export function offerUndo(text, undo) {
  hide()
  $('toastText').textContent = text
  $('toast').hidden = false
  pending = { undo, timer: setTimeout(hide, SHOW_MS) }
}

/** Runs the pending undo, if any. Returns whether there was one. */
export function undoLast() {
  if (!pending) return false
  const { undo } = pending
  hide()
  void undo()
  return true
}

$('toastUndo').onclick = () => { undoLast() }
