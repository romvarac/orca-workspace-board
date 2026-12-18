// The standup summary dialog.
import { $, request, showError, ui } from '../ui.js'

// Standup summary: built by the worker from card history, copied as plain text.
async function loadStandup() {
  const b = ui.board()
  if (!b) return
  $('suText').value = 'Building…'
  $('suCopied').textContent = ''
  try {
    const { text } = await request('board.standup', { boardId: b.id, hours: Number($('suPeriod').value) })
    $('suText').value = text
  } catch (error) {
    $('suText').value = ''
    showError(error)
  }
}
$('standup').onclick = () => { $('standupDialog').hidden = false; void loadStandup(); $('suPeriod').focus() }
$('suPeriod').onchange = () => { void loadStandup() }
$('suClose').onclick = () => { $('standupDialog').hidden = true }
$('standupDialog').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('standupDialog').hidden = true })
$('suCopy').onclick = async () => {
  const text = $('suText')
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
  $('suCopied').textContent = copied ? 'Copied.' : 'Selected: press Cmd+C (Ctrl+C) to copy.'
}
