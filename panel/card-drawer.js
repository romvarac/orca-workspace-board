import { drawSessionLinks } from './session-links.js'
import { drawNotes } from './card-notes.js'
import { closable } from './overlay.js'

// The drawer for a workspace card: its agents, the latest output of a terminal, a reply box that
// types into that terminal, and the card's history. Everything shown is set as text, never HTML.

const $ = (id) => document.getElementById(id)
const el = (tag, cls, text) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text != null) e.textContent = text
  return e
}

const AGENT_STATE = { working: 'Working', blocked: 'Needs you', waiting: 'Needs you', done: 'Finished' }
const STATUS_LABEL = { working: 'Working', permission: 'Needs you', done: 'Agent done', active: 'Terminal open', inactive: 'Idle', none: 'Idle' }

let current = null // { ws, deps, terminalId }

/** Shows an error inside the drawer, where the person is looking, and on the board. */
function fail(error) {
  const box = $('cError')
  box.textContent = `${error?.message || 'Something went wrong'}${error?.code ? ` (${error.code})` : ''}`
  box.hidden = false
  current?.deps.showError(error)
}
const clearError = () => { $('cError').hidden = true }

function stamp(ms) {
  const d = new Date(ms)
  const today = new Date().toDateString() === d.toDateString()
  return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function drawOutput(lines) {
  const pre = $('cOutput')
  pre.textContent = lines.length ? lines.join('\n') : 'No output yet.'
  pre.scrollTop = pre.scrollHeight
}

function drawAgents(agents) {
  const list = $('cAgents')
  list.textContent = ''
  if (!agents.length) list.append(el('li', 'muted', 'No agents found in this workspace.'))
  for (const a of agents) {
    const li = el('li')
    li.append(el('span', 'tag', a.agent ?? 'agent'), el('span', 'title', a.title || 'Untitled session'), el('span', 'muted', AGENT_STATE[a.state] ?? a.state))
    if (a.terminalId) {
      const show = el('button', null, 'Show output')
      show.type = 'button'
      show.onclick = () => selectTerminal(a.terminalId)
      li.append(show)
    }
    if (a.resumable) {
      const resume = el('button', null, 'Resume')
      resume.type = 'button'
      resume.title = 'Start this conversation again, with its context'
      resume.onclick = async () => {
        resume.disabled = true
        try {
          await current.deps.request('card.resume', { workspaceId: current.ws.id, sessionId: a.sessionId }, 60000)
          await refreshAll()
        } catch (error) {
          fail(error)
          resume.disabled = false
        }
      }
      li.append(resume)
    }
    list.append(li)
  }
}

function drawHistory(entries) {
  const list = $('cHistory')
  list.textContent = ''
  if (!entries.length) list.append(el('li', 'muted', 'Nothing recorded yet.'))
  for (const e of entries) {
    const li = el('li')
    const time = el('time', null, stamp(e.at))
    time.dateTime = new Date(e.at).toISOString()
    li.append(time, el('span', null, e.text))
    list.append(li)
  }
}

function drawHeader(ws) {
  $('cName').textContent = ws.name
  $('cMeta').textContent = [ws.project, ws.branch, ws.dev && ws.dev.branch ? `dev: ${ws.dev.branch}` : '', ws.hostId && ws.hostId !== 'local' ? ws.hostId : ''].filter(Boolean).join(' · ')
  const chips = $('cChips')
  chips.textContent = ''
  const state = ws.status?.state ?? 'none'
  chips.append(el('span', `chip ${state}`, STATUS_LABEL[state] ?? 'Idle'))
  $('cReplyBox').classList.toggle('needs', state === 'permission')
  const actions = $('cActions')
  actions.textContent = ''
  if (ws.pr) actions.append(current.deps.prRow(ws.pr))
  for (const button of current.deps.extraActions(ws)) actions.append(button)
  drawHandoff(ws.pr?.state === 'OPEN' ? ws.pr.handoff : null)
}

// What the agent said about its own work, from the request description: shown as text only.
function drawHandoff(handoff) {
  const box = $('cHandoff')
  box.textContent = ''
  box.hidden = !handoff
  if (!handoff) return
  const said = handoff.confident === true ? 'Agent is confident'
    : handoff.confident === false ? `Agent is not confident${handoff.reason ? `: ${handoff.reason}` : ''}`
      : 'Agent did not say whether it is confident'
  box.append(el('p', handoff.confident === false ? 'warn' : 'muted', said))
  if (!handoff.assumptions.length) return
  const list = el('ul', 'muted')
  for (const text of handoff.assumptions) list.append(el('li', null, text))
  box.append(el('p', 'muted', 'Assumptions:'), list)
}

async function selectTerminal(terminalId) {
  current.terminalId = terminalId
  $('cTerminal').value = terminalId
  const { output } = await current.deps.request('card.output', { workspaceId: current.ws.id, terminalId })
  drawOutput(output)
}

async function refreshAll() {
  if (!current) return
  const ws = current.ws
  const details = await current.deps.request('card.details', { workspaceId: ws.id })
  if (current?.ws.id !== ws.id) return
  const pick = $('cTerminal')
  pick.textContent = ''
  for (const t of details.terminals) pick.append(new Option(t.title || t.id, t.id))
  const keep = details.terminals.some((t) => t.id === current.terminalId) ? current.terminalId : details.terminalId
  current.terminalId = keep
  if (keep) pick.value = keep
  pick.disabled = !details.terminals.length
  $('cSend').disabled = !keep
  drawAgents(details.agents)
  if (keep && keep !== details.terminalId) {
    await selectTerminal(keep)
  } else {
    drawOutput(details.output)
  }
  drawHistory(details.entries)
  drawMeta()
  await drawSessionLinks($('cSessions'), ws, { request: current.deps.request, fail, refresh: refreshAll })
}

// Due date and notes save at once; each change reloads the board, then redraws this section.
function drawMeta() {
  const ws = current.ws
  const meta = current.deps.meta(ws.id)
  $('cDue').value = meta.due
  const afterChange = async () => {
    await current?.deps.reload()
    if (current?.ws.id === ws.id) drawMeta()
  }
  drawNotes($('cNotes'), ws.id, meta.notes, { request: current.deps.request, fail, refresh: afterChange })
}

async function setDue(due) {
  if (!current) return
  try {
    await current.deps.request('card.due', { cardId: current.ws.id, due })
    await current.deps.reload()
    if (current) drawMeta()
  } catch (error) {
    fail(error)
  }
}

$('cDue').addEventListener('change', () => { void setDue($('cDue').value) })
$('cDueClear').addEventListener('click', () => { void setDue('') })

export function closeCardDrawer() {
  $('cardDialog').hidden = true
  current = null
}

export function isCardDrawerOpen() {
  return !$('cardDialog').hidden
}

/**
 * Opens the drawer for a workspace. `deps`: request(name, input, timeout), showError(error),
 * prRow(pr) -> element, extraActions(ws) -> buttons (Open, Fix it), focusReply (bool), replyText
 * (text put in the reply box, never sent by itself), meta(workspaceId) -> its `{ due, notes }`
 * after the latest reload, reload() to fetch the board again.
 */
export async function openCardDrawer(ws, deps, focusReply = false, replyText = '') {
  current = { ws, deps, terminalId: null }
  clearError()
  drawHeader(ws)
  $('cAgents').textContent = ''
  $('cHistory').textContent = ''
  drawOutput(['Loading…'])
  // A prefilled reply (such as Ask for PR) still waits for the person to press Send.
  $('cReply').value = replyText
  $('cardDialog').hidden = false
  ;(focusReply ? $('cReply') : $('cClose')).focus()
  try {
    await refreshAll()
  } catch (error) {
    drawOutput([])
    fail(error)
  }
}

/** Redraws an open drawer with the workspace's newest row (status, PR) after the board reloads. */
export function updateCardDrawer(ws) {
  if (!current || !ws || ws.id !== current.ws.id) return
  current.ws = ws
  drawHeader(ws)
}

$('cClose').onclick = closeCardDrawer
closable('cardDialog', closeCardDrawer)
$('cRefresh').onclick = () => { refreshAll().catch((error) => fail(error)) }
$('cTerminal').onchange = () => { selectTerminal($('cTerminal').value).catch((error) => fail(error)) }
$('cReplyForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (!current?.terminalId) return
  const send = $('cSend')
  send.disabled = true
  try {
    await current.deps.request('card.reply', {
      workspaceId: current.ws.id,
      terminalId: current.terminalId,
      text: $('cReply').value,
      enter: $('cEnter').checked
    })
    $('cReply').value = ''
    clearError()
    // Give the agent a moment to answer, then show what it printed.
    setTimeout(() => { refreshAll().catch(() => undefined) }, 1200)
  } catch (error) {
    fail(error)
  } finally {
    send.disabled = false
  }
})
