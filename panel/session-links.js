// The drawer's "Agent sessions" section: sessions linked to this card by hand, and a picker for
// sessions from Orca's history that belong to no workspace (an agent run in a plain terminal).
import { el } from './ui.js'
import { formatTokens } from '../worker/usage.mjs'

const when = (ms) => (ms ? new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')

function sessionLine(s) {
  const li = el('li')
  li.append(el('span', 'tag', s.agent), el('span', 'title', s.title || 'Untitled session'))
  const meta = el('span', 'muted', [s.branch, `${formatTokens(s.tokens)} tokens`, when(s.updatedAt)].filter(Boolean).join(' · '))
  li.append(meta)
  return li
}

/**
 * Draws the section into `box` for workspace `ws`. `deps`: request(name, input, timeout),
 * fail(error), refresh() to redraw the drawer after a change.
 */
export async function drawSessionLinks(box, ws, deps) {
  box.textContent = ''
  let lists
  try {
    lists = await deps.request('sessions.list', { workspaceId: ws.id })
  } catch (error) {
    box.append(el('p', 'muted', error?.code === 'unavailable' ? 'This Orca has no agent session history.' : 'Could not read agent sessions.'))
    return
  }
  const linked = el('ul', 'agents')
  if (!lists.linked.length) linked.append(el('li', 'muted', 'No outside sessions linked. Link one to count its tokens here and resume it in this workspace.'))
  for (const s of lists.linked) {
    const li = sessionLine(s)
    if (s.resumable) {
      const resume = el('button', null, 'Resume here')
      resume.type = 'button'
      resume.title = 'Continue this conversation in this workspace'
      resume.onclick = async () => {
        resume.disabled = true
        try { await deps.request('sessions.resume', { workspaceId: ws.id, sessionId: s.sessionId }, 60000); await deps.refresh() } catch (error) { deps.fail(error); resume.disabled = false }
      }
      li.append(resume)
    }
    const unlink = el('button', null, 'Unlink')
    unlink.type = 'button'
    unlink.onclick = async () => {
      try { await deps.request('sessions.link', { workspaceId: ws.id, sessionId: s.sessionId, linked: false }); await deps.refresh() } catch (error) { deps.fail(error) }
    }
    li.append(unlink)
    linked.append(li)
  }
  box.append(linked)

  if (!lists.free.length) return
  const open = el('button', null, `Link a session… (${lists.free.length})`)
  open.type = 'button'
  const picker = el('ul', 'agents picker')
  picker.hidden = true
  open.onclick = () => { picker.hidden = !picker.hidden }
  for (const s of lists.free) {
    const li = sessionLine(s)
    if (s.branch && s.branch === ws.branch) li.classList.add('same-branch')
    const link = el('button', 'primary', 'Link')
    link.type = 'button'
    link.onclick = async () => {
      link.disabled = true
      try { await deps.request('sessions.link', { workspaceId: ws.id, sessionId: s.sessionId, linked: true }); await deps.refresh() } catch (error) { deps.fail(error); link.disabled = false }
    }
    li.append(link)
    picker.append(li)
  }
  box.append(open, picker)
}
