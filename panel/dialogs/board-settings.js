// The New board and Board settings dialog.
import { $, el, request, showError, store, ui } from '../ui.js'
import { closable } from '../overlay.js'
import { FACTORY_COLUMNS as FACTORY } from '../../worker/board-state.mjs'
import { parseStations, stationsText } from '../../worker/stations.mjs'
import { DEFAULT_PROMPT_TEMPLATE } from '../../worker/task-details.mjs'

let editing = null

// New and edit board dialog.
function columnsToText(cols) {
  return cols.map((c) => (c.limit ? `${c.name} | ${c.limit}` : c.name)).join('\n')
}
function textToColumns(text, old) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const [rawName, rawLimit] = line.split('|').map((s) => s.trim())
    const match = old.find((c) => c.name.toLowerCase() === rawName.toLowerCase())
    const limit = Number.parseInt(rawLimit, 10)
    return { id: match?.id, name: rawName, ...(limit > 0 ? { limit } : {}) }
  })
}

// The dev rule moves cards into a column named Testing, so say so when the board has none.
function updateDevHint() {
  const hasTesting = $('fColumns').value.split('\n').some((line) => line.split('|')[0].trim().toLowerCase() === 'testing')
  $('fDevHint').hidden = !$('fDev').checked || hasTesting
}
$('fDev').addEventListener('change', updateDevHint)
$('fColumns').addEventListener('input', updateDevHint)

// Fills a project picker from Orca's Git projects, keeping `chosen` even before the list loads.
async function fillProjectChoice(sel, chosen, emptyLabel) {
  sel.textContent = ''
  sel.append(new Option(emptyLabel, ''))
  if (chosen) sel.append(new Option('Loading…', chosen))
  sel.value = chosen
  try {
    const { projects } = await request('projects.list')
    sel.textContent = ''
    sel.append(new Option(emptyLabel, ''))
    for (const p of projects) sel.append(new Option(p.hostId && p.hostId !== 'local' ? `${p.name} (${p.hostId})` : p.name, p.id))
    sel.value = projects.some((p) => p.id === chosen) ? chosen : ''
  } catch (error) {
    showError(error)
  }
}

export function openDialog(b) {
  editing = b
  $('dlgTitle').textContent = b ? 'Board settings' : 'New board'
  $('fName').value = b?.name ?? ''
  const kind = b?.source.kind ?? 'prefix'
  document.querySelectorAll('input[name=src]').forEach((r) => { r.checked = r.value === kind })
  $('fPrefix').value = b?.source.prefix ?? ''
  const chosen = new Set(b?.source.projects ?? [])
  const box = $('fProjects')
  box.textContent = ''
  const projects = [...new Set(ui.data.workspaces.map((w) => w.project).filter(Boolean))].sort()
  if (!projects.length) box.append(el('span', 'muted', 'No projects found'))
  for (const p of projects) {
    const l = el('label')
    const c = el('input')
    c.type = 'checkbox'
    c.value = p
    c.checked = chosen.has(p)
    l.append(c, document.createTextNode(p))
    box.append(l)
  }
  $('fColumns').value = columnsToText(b?.columns ?? FACTORY)
  $('fStations').value = stationsText(b?.stations ?? [], b?.columns ?? [])
  $('fAuto').checked = b?.autoReview ?? true
  $('fStart').checked = b?.autoStart ?? true
  $('fDone').checked = b?.autoDone ?? true
  $('fMerged').checked = b?.autoMerged ?? true
  $('fDev').checked = b?.autoDev ?? true
  updateDevHint()
  $('fReady').checked = b?.requireReady ?? true
  $('fAgent').value = b?.defaultAgent ?? ''
  $('fOpen').checked = b?.defaultOpen ?? false
  $('fAutopilot').checked = b?.autopilot ?? false
  $('fPaused').checked = b?.automationPaused ?? false
  $('fAskPr').checked = b?.loop?.askPr ?? false
  $('fFixCi').checked = b?.loop?.fixCi ?? false
  $('fRebase').checked = b?.loop?.rebase ?? false
  $('fLoopCap').value = String(b?.loopCap ?? 10)
  $('fBudget').value = String(b?.cardTokenBudget ?? 0)
  $('fCap').value = String(b?.autopilotCap ?? 5)
  $('fGate').value = String(b?.reviewGate ?? 0)
  $('fArchive').value = String(b?.archiveAfterDays ?? 14)
  $('fCleanup').value = String(b?.cleanupDays ?? 7)
  const pick = $('fTaskTemplate')
  pick.textContent = ''
  pick.append(new Option('None', ''))
  for (const t of ui.data?.templates ?? []) pick.append(new Option(t.name, t.id))
  pick.value = (ui.data?.templates ?? []).some((t) => t.id === b?.defaultTemplateId) ? b.defaultTemplateId : ''
  $('fReviewers').value = (b?.reviewers ?? []).join(', ')
  fillProjectChoice($('fProject'), b?.defaultProjectId ?? '', 'Ask each time')
  $('fTemplate').value = b?.promptTemplate ?? DEFAULT_PROMPT_TEMPLATE
  $('fDelete').hidden = !b || ui.data.boards.length <= 1
  // Backups cover every board, so they belong to Board settings, not to New board.
  $('bkSection').hidden = !b
  $('dialog').hidden = false
  $('fName').focus()
}
const closeDialog = () => { $('dialog').hidden = true; editing = null }

$('boardForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  const kind = document.querySelector('input[name=src]:checked')?.value ?? 'all'
  const input = {
    name: $('fName').value,
    source: {
      kind,
      prefix: $('fPrefix').value,
      projects: [...$('fProjects').querySelectorAll('input:checked')].map((c) => c.value)
    },
    columns: textToColumns($('fColumns').value, editing?.columns ?? FACTORY),
    autoReview: $('fAuto').checked,
    autoStart: $('fStart').checked,
    autoDone: $('fDone').checked,
    autoMerged: $('fMerged').checked,
    autoDev: $('fDev').checked,
    requireReady: $('fReady').checked,
    defaultProjectId: $('fProject').value,
    defaultAgent: $('fAgent').value,
    defaultOpen: $('fOpen').checked,
    autopilot: $('fAutopilot').checked,
    automationPaused: $('fPaused').checked,
    loop: { askPr: $('fAskPr').checked, fixCi: $('fFixCi').checked, rebase: $('fRebase').checked },
    loopCap: Number.parseInt($('fLoopCap').value, 10) || 10,
    cardTokenBudget: Math.max(0, Number.parseInt($('fBudget').value, 10) || 0),
    autopilotCap: Number.parseInt($('fCap').value, 10) || 5,
    reviewGate: Math.max(0, Number.parseInt($('fGate').value, 10) || 0),
    archiveAfterDays: Math.max(0, Number.parseInt($('fArchive').value, 10) || 0),
    cleanupDays: Math.min(60, Math.max(0, Number.parseInt($('fCleanup').value, 10) || 0)),
    defaultTemplateId: $('fTaskTemplate').value,
    reviewers: $('fReviewers').value,
    promptTemplate: $('fTemplate').value
  }
  // Stations are matched to the columns saved so far; a column added in this same form needs a first save.
  const parsed = parseStations($('fStations').value, input.columns.filter((c) => c.id))
  if (parsed.errors.length) return showError(new Error(`Stations: ${parsed.errors.join('; ')}`))
  input.stations = parsed.stations
  input.stationsOn = true
  try {
    const res = await request('board.save', { board: input, boardId: editing?.id })
    ui.boardId = res.boardId
    store.set('board', ui.boardId)
    closeDialog()
    await ui.load()
  } catch (error) {
    showError(error)
  }
})
$('fCancel').onclick = closeDialog
$('fClose').onclick = closeDialog
$('fDelete').onclick = async () => {
  if (!editing) return
  const id = editing.id
  closeDialog()
  await ui.act('board.delete', { boardId: id })
}
closable('dialog', closeDialog)
$('editBoard').onclick = () => { const b = ui.board(); if (b) openDialog(b) }
