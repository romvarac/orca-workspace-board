// The release notes dialog.
import { $, request, showError, ui } from '../ui.js'
import { closable } from '../overlay.js'

const WEEK_MS = 7 * 86400000

const dayValue = (ms) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Release notes: built by the worker from card history for the chosen days, copied as plain text.
async function loadNotes() {
  const b = ui.board()
  if (!b || !$('rnFrom').value || !$('rnTo').value) return
  $('rnText').value = 'Building…'
  $('rnCopied').textContent = ''
  try {
    const { text } = await request('board.releaseNotes', { boardId: b.id, from: $('rnFrom').value, to: $('rnTo').value })
    $('rnText').value = text
  } catch (error) {
    $('rnText').value = ''
    showError(error)
  }
}
$('releaseNotes').onclick = () => {
  // A new look starts at the last 7 days; picked dates stay while the board is open.
  if (!$('rnTo').value) {
    $('rnTo').value = dayValue(Date.now())
    $('rnFrom').value = dayValue(Date.now() - WEEK_MS)
  }
  $('releaseNotesDialog').hidden = false
  void loadNotes()
  $('rnFrom').focus()
}
$('rnFrom').onchange = () => { void loadNotes() }
$('rnTo').onchange = () => { void loadNotes() }
$('rnClose').onclick = () => { $('releaseNotesDialog').hidden = true }
closable('releaseNotesDialog', () => { $('releaseNotesDialog').hidden = true })
$('rnCopy').onclick = async () => {
  const text = $('rnText')
  text.focus()
  text.select()
  // The panel frame may refuse the clipboard API; selecting first lets Cmd/Ctrl+C work anyway.
  let copied = false
  try {
    await navigator.clipboard.writeText(text.value)
    copied = true
  } catch {
    try { copied = document.execCommand('copy') } catch {}
  }
  $('rnCopied').textContent = copied ? 'Copied.' : 'Selected: press Cmd+C (Ctrl+C) to copy.'
}
