// Needs attention: everything waiting on you across all boards, with the action for each.
import { $, el, ui } from '../ui.js'
import { attentionItems } from '../../worker/attention.mjs'
import { ASK_FOR_PR_TEXT } from '../../worker/review-rules.mjs'
import { openFix, rebaseIt, rebasing, revertIt, reverting } from '../dialogs/fix.js'
import { openMerge } from '../dialogs/merge.js'

export const ATTENTION = '__attention'
const ACTION_LABEL = { reply: 'Reply', fix: 'Fix it', rebase: 'Rebase it', merge: 'Merge', 'ask-pr': 'Ask for PR', open: 'Open', details: 'Details', revert: 'Revert' }
function runAction(item, action) {
  if (action === 'details') return ui.editTask(item.task)
  const ws = item.ws
  if (action === 'reply') return ui.openDrawer(ws, true)
  if (action === 'fix') return openFix(ws)
  if (action === 'rebase') return rebaseIt(ws)
  if (action === 'revert') return revertIt(ws)
  if (action === 'merge') return openMerge(ws)
  if (action === 'ask-pr') return ui.openDrawer(ws, true, ASK_FOR_PR_TEXT)
  return ui.openDrawer(ws)
}
export function renderAttention() {
  const q = $('search').value.trim().toLowerCase()
  const items = attentionItems(ui.data).filter((i) => !q || `${i.name} ${i.project}`.toLowerCase().includes(q))
  $('boardName').textContent = 'Needs attention'
  $('summary').textContent = items.length ? `${items.length} ${items.length === 1 ? 'item' : 'items'} across ${ui.data.boards.length} ${ui.data.boards.length === 1 ? 'board' : 'boards'}` : 'Nothing needs you right now.'
  $('pilot').hidden = true
  const host = $('board')
  host.textContent = ''
  host.classList.remove('narrow')
  const list = el('ul', 'attention')
  for (const item of items) {
    const li = el('li')
    const head = el('div', 'top')
    head.append(el('span', 'tag', item.kind === 'task' ? 'Task' : 'Workspace'), el('span', 'name', item.name))
    const meta = el('div', 'meta', [item.project, item.boards.join(', ')].filter(Boolean).join(' · '))
    const why = el('div', 'row')
    for (const r of item.reasons) why.append(el('span', `why ${r.key}`, r.label))
    const acts = el('div', 'row')
    for (const action of [...new Set(item.reasons.map((r) => r.action))]) {
      const button = el('button', action === item.reasons[0].action ? 'primary' : null, ACTION_LABEL[action])
      button.type = 'button'
      if (action === 'rebase' || action === 'revert') {
        // Disabled while the request is in flight, so a double click starts one agent.
        button.disabled = (action === 'rebase' ? rebasing : reverting).has(item.ws.id)
        button.onclick = async () => {
          button.disabled = true
          await runAction(item, action)
          button.disabled = false
        }
      } else button.onclick = () => runAction(item, action)
      acts.append(button)
    }
    li.append(head, meta, why, acts)
    list.append(li)
  }
  if (!items.length) list.append(el('li', 'muted', 'No agent is waiting, no CI is failing, and nothing is stuck.'))
  host.append(list)
}
