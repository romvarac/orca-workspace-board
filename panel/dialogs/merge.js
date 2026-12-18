// Merge from the board: the Merge button and its confirm dialog.
import { $, el, request, showError, store, ui } from '../ui.js'
import { closable } from '../overlay.js'
import { closeCardDrawer } from '../card-drawer.js'
import { mergeEligibility } from '../../worker/merge-rules.mjs'

// Merge from the board: shown for approved requests whose CI is not failing or running.
export const canMerge = (ws) => (!ws.hostId || ws.hostId === 'local') && mergeEligibility(ws.pr).ok
let merging = null
export function mergeButton(ws, fromDrawer = false) {
  const button = el('button', null, 'Merge')
  button.type = 'button'
  button.title = `Merge ${ws.pr.kind === 'MR' ? 'MR !' : 'PR #'}${ws.pr.number}`
  button.onclick = (e) => {
    e.stopPropagation()
    if (fromDrawer) closeCardDrawer()
    openMerge(ws)
  }
  return button
}
export function openMerge(ws) {
  merging = ws.id
  const name = `${ws.pr.kind === 'MR' ? 'merge request !' : 'pull request #'}${ws.pr.number}`
  $('mWhat').textContent = `Merge ${name} of ${ws.name}${ws.project ? ` (${ws.project})` : ''} into its base branch?`
  $('mMethod').value = store.get('mergeMethod') || 'squash'
  $('mergeDialog').hidden = false
  $('mMethod').focus()
}
const closeMerge = () => { $('mergeDialog').hidden = true; merging = null }
$('mCancel').onclick = closeMerge
$('mClose').onclick = closeMerge
closable('mergeDialog', closeMerge)
$('mergeForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (!merging) return
  const go = $('mGo')
  go.disabled = true
  go.textContent = 'Merging…'
  store.set('mergeMethod', $('mMethod').value)
  try {
    await request('review.merge', { workspaceId: merging, method: $('mMethod').value }, 60000)
    closeMerge()
    showError(null)
    await ui.load()
  } catch (error) {
    closeMerge()
    showError(error)
  } finally {
    go.disabled = false
    go.textContent = 'Merge'
  }
})
