// Backup controls in board settings: save every board to a file, restore one, undo a restore.
import { $, request, showError, ui } from '../ui.js'
import { STORE_KEY, normalizeState } from '../../worker/board-state.mjs'
import { RESTORE_STAGING_KEY, backupFileName, makeBackup, readBackup } from '../../worker/backup.mjs'

const NOTE = 'A restore replaces every board here; the boards it replaces are kept until you undo it or restore again.'
let chosen = null // the parsed backup file waiting for "Replace…"

const note = (text) => { $('bkNote').textContent = text }

async function refreshInfo() {
  try {
    const info = await request('backup.info')
    $('bkUndo').hidden = !info.canUndoRestore
  } catch {
    $('bkUndo').hidden = true
  }
  // The worker keeps the boards as each of the last 7 days began.
  const select = $('bkDays')
  select.textContent = ''
  let days = []
  try { days = await request('backup.days') } catch {}
  for (const d of days) {
    select.append(new Option(`${new Date(d.savedAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · ${d.boards} boards, ${d.tasks} tasks`, d.day))
  }
  if (!days.length) select.append(new Option('None yet', ''))
  select.disabled = !days.length
  $('bkDayRestore').disabled = !days.length
}

// The panel shares the worker's storage, so it reads the boards directly: no size cap on requests.
$('bkSave').onclick = async () => {
  if (!orca.files?.saveAs) return note('This Orca cannot save files from a plugin.')
  try {
    const state = normalizeState(await orca.storage.get(STORE_KEY))
    const result = await orca.files.saveAs({
      suggestedName: backupFileName(),
      mimeType: 'application/json',
      data: JSON.stringify(makeBackup(state), null, 2)
    })
    note(result.status === 'saved' ? `Saved ${state.boards.length} boards and ${state.tasks.length} tasks.` : NOTE)
  } catch (error) {
    showError(error)
  }
}

$('bkRestore').onclick = () => { $('bkFile').value = ''; $('bkFile').click() }

$('bkFile').onchange = async () => {
  const file = $('bkFile').files?.[0]
  chosen = null
  $('bkConfirm').hidden = true
  if (!file) return
  let parsed
  try { parsed = JSON.parse(await file.text()) } catch { return note('That file is not readable JSON.') }
  const read = readBackup(parsed)
  if (!read.ok) return note(read.error)
  chosen = parsed
  const s = read.summary
  const when = s.exportedAt ? ` saved ${new Date(s.exportedAt).toLocaleString()}` : ''
  const warnings = [
    s.autopilotBoards.length ? `Autopilot was on for ${s.autopilotBoards.join(', ')}; it will be off after the restore.` : '',
    s.stationBoards.length ? `${s.stationBoards.join(', ')} have stations; they stay off until you save the board's settings.` : '',
    s.customPromptBoards.length ? `Check the prompt template of ${s.customPromptBoards.join(', ')} before starting agents: it is not the default.` : '',
    s.featureContractBoards.length ? `Check the feature contracts on ${s.featureContractBoards.join(', ')} before starting agents.` : ''
  ].filter(Boolean).join(' ')
  note(`Backup${when}: ${s.boards} boards, ${s.tasks} tasks, ${s.records} records, history for ${s.cardsWithHistory} cards. Restoring replaces everything on your boards now. ${warnings}`.trim())
  $('bkConfirm').hidden = false
}

$('bkConfirm').onclick = async () => {
  if (!chosen) return
  $('bkConfirm').disabled = true
  try {
    // Staged in storage, then swapped in by the worker inside its write queue.
    await orca.storage.set(RESTORE_STAGING_KEY, chosen)
    const { summary } = await request('backup.restore')
    chosen = null
    $('bkConfirm').hidden = true
    note(`Restored ${summary.boards} boards and ${summary.tasks} tasks. Undo the restore to get the boards it replaced.`)
    await ui.load()
    await refreshInfo()
  } catch (error) {
    showError(error)
  } finally {
    $('bkConfirm').disabled = false
  }
}

$('bkDayRestore').onclick = async () => {
  const day = $('bkDays').value
  if (!day) return
  // Two clicks: the first says what will happen, the second restores.
  if ($('bkDayRestore').dataset.armed !== day) {
    $('bkDayRestore').dataset.armed = day
    $('bkDayRestore').textContent = 'Click again to replace all my boards'
    return
  }
  delete $('bkDayRestore').dataset.armed
  $('bkDayRestore').textContent = 'Restore that day'
  try {
    const { summary } = await request('backup.restoreDay', { day })
    note(`Restored ${summary.boards} boards and ${summary.tasks} tasks from that day. Undo the restore to get the boards it replaced.`)
    await ui.load()
    await refreshInfo()
  } catch (error) {
    showError(error)
  }
}
$('bkDays').onchange = () => { delete $('bkDayRestore').dataset.armed; $('bkDayRestore').textContent = 'Restore that day' }

$('bkUndo').onclick = async () => {
  try {
    await request('backup.revert')
    note('Undone: your boards are back as they were before the restore.')
    await ui.load()
    await refreshInfo()
  } catch (error) {
    showError(error)
  }
}

$('editBoard').addEventListener('click', () => {
  chosen = null
  $('bkConfirm').hidden = true
  $('bkDays').onchange()
  note(NOTE)
  void refreshInfo()
})
