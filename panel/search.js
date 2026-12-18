// Search everything: as you type in the search box, a list of matching cards on every board,
// with where each matched. Picking one goes to its board and opens it. The box still filters the
// board you are on, as before.
import { $, el, request } from './ui.js'

const WAIT_MS = 200
const WHERE = { title: 'title', label: 'label', description: 'description', criteria: 'acceptance criteria', checklist: 'checklist', note: 'note', history: 'history', branch: 'branch', project: 'project' }
let timer = null
let asked = 0

function hide() {
  $('searchResults').hidden = true
  $('searchResults').textContent = ''
}

/** `openResult(result)` goes to the result's board and opens the card. */
export function installSearch(openResult) {
  const box = $('search')
  const list = $('searchResults')

  async function run() {
    const query = box.value.trim()
    const ticket = ++asked
    if (query.length < 2) return hide()
    let results
    let failure = null
    try {
      results = await request('search.all', { query })
    } catch (error) {
      failure = error
    }
    if (ticket !== asked) return // a newer search is on its way; its answer wins
    list.textContent = ''
    if (failure) {
      list.append(el('li', 'muted', `Search failed: ${failure?.message ?? 'unknown error'}. Try again.`))
      list.hidden = false
      return
    }
    if (!results.length) list.append(el('li', 'muted', 'No card on any board matches.'))
    for (const r of results) {
      const li = el('li')
      const pick = el('button', 'result')
      pick.type = 'button'
      pick.append(el('span', 'result-name', r.name), el('span', 'muted', ` · ${r.boardName} · ${r.kind === 'removed' ? 'removed, ' : ''}${WHERE[r.where] ?? r.where}`))
      if (r.where !== 'title' && r.snippet) pick.append(el('span', 'result-snippet', r.snippet))
      pick.onclick = () => { hide(); openResult(r) }
      li.append(pick)
      list.append(li)
    }
    list.hidden = false
  }

  box.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(() => { void run() }, WAIT_MS)
  })
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide()
    if (e.key === 'ArrowDown' && !list.hidden) { e.preventDefault(); list.querySelector('button')?.focus() }
  })
  list.addEventListener('keydown', (e) => {
    const buttons = [...list.querySelectorAll('button')]
    const i = buttons.indexOf(document.activeElement)
    if (e.key === 'ArrowDown') { e.preventDefault(); buttons[i + 1]?.focus() }
    if (e.key === 'ArrowUp') { e.preventDefault(); (buttons[i - 1] ?? box).focus() }
    if (e.key === 'Escape') { hide(); box.focus() }
  })
  // Clicking anywhere else closes the list.
  document.addEventListener('pointerdown', (e) => { if (!list.hidden && !list.contains(e.target) && e.target !== box) hide() })
}
