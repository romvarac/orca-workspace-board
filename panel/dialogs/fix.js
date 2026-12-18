// Fix it: the dialog that restarts an agent with review comments and failing checks.
import { $, el, request, showError, store, START_TIMEOUT_MS, ui } from '../ui.js'
import { closable } from '../overlay.js'
import { buildFixPrompt, cleanAuthor, cleanBody, cleanPath, makeMarker } from '../../worker/fix-prompt.mjs'

// Fix it: start the agent again in a workspace with what reviewers and CI said.
const FIX_LABELS = new Set(['Changes requested', 'Open threads', 'Conflicts'])
export const needsFix = (pr) => pr?.state === 'OPEN' && (pr.checks === 'failing' || FIX_LABELS.has(pr.label))
export const canFix = (ws) => !ws.hostId || ws.hostId === 'local'
let fixing = null
let fixFeedback = null
let fixPicks = new Set()
let fixMarker = ''
const rebuildFixPrompt = () => { $('xPrompt').value = buildFixPrompt(fixFeedback, fixPicks, fixMarker) }

function drawFixComments() {
  const list = $('xComments')
  list.textContent = ''
  if (!fixFeedback.comments.length) list.append(el('li', 'muted', 'No open review comments.'))
  for (const c of fixFeedback.comments) {
    const li = el('li', c.trusted ? '' : 'outside')
    const label = el('label')
    const box = el('input')
    box.type = 'checkbox'
    box.checked = fixPicks.has(c.id)
    box.onchange = () => {
      if (box.checked) fixPicks.add(c.id)
      else fixPicks.delete(c.id)
      rebuildFixPrompt()
    }
    const body = el('span')
    const who = el('span', 'who', cleanAuthor(c.author))
    body.append(who)
    if (!c.trusted) body.append(el('span', 'badge', 'outside contributor'))
    if (c.path) body.append(document.createTextNode(` · ${cleanPath(c.path)}${Number.isInteger(c.line) ? `:${c.line}` : ''}`))
    body.append(el('span', 'text', cleanBody(c.body)))
    label.append(box, body)
    li.append(label)
    list.append(li)
  }
}

export async function openFix(ws) {
  fixing = ws.id
  $('fixWhat').textContent = `${ws.name} · ${ws.pr.kind === 'MR' ? 'MR !' : 'PR #'}${ws.pr.number} · ${ws.pr.label}${ws.pr.checks === 'failing' ? ' · CI failing' : ''}`
  const agents = $('xAgent')
  if (!agents.options.length) for (const o of $('sAgent').options) agents.append(new Option(o.text, o.value))
  agents.value = store.get('startAgent') || 'claude'
  $('xPrompt').value = 'Reading the review comments and checks…'
  $('xComments').textContent = ''
  $('xGo').disabled = true
  $('fixDialog').hidden = false
  try {
    const { feedback, picks } = await request('fix.prepare', { workspaceId: ws.id }, 60000)
    if (fixing !== ws.id) return
    fixFeedback = feedback
    fixPicks = new Set(picks)
    fixMarker = makeMarker()
    drawFixComments()
    rebuildFixPrompt()
    $('xGo').disabled = false
    $('xPrompt').focus()
  } catch (error) {
    $('xPrompt').value = ''
    showError(error)
  }
}
const closeFix = () => { $('fixDialog').hidden = true; fixing = null; fixFeedback = null }
$('xCancel').onclick = closeFix
$('xClose').onclick = closeFix
closable('fixDialog', closeFix)
$('fixForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (!fixing) return
  const go = $('xGo')
  go.disabled = true
  go.textContent = 'Starting…'
  try {
    await request('fix.start', { workspaceId: fixing, agent: $('xAgent').value, prompt: $('xPrompt').value }, START_TIMEOUT_MS)
    store.set('startAgent', $('xAgent').value)
    closeFix()
    showError(null)
    await ui.load()
  } catch (error) {
    showError(error)
  } finally {
    go.disabled = false
    go.textContent = 'Start'
  }
})
