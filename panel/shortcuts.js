// Keyboard shortcuts for the board. Off while typing in a field or while a dialog is open.
// `actions` comes from board.js: what each key does to the focused card.

export const SHORTCUTS = [
  ['j / ↓', 'Next card in the column'],
  ['k / ↑', 'Previous card in the column'],
  ['h / ←', 'Card in the column to the left'],
  ['l / →', 'Card in the column to the right'],
  ['[ / ]', 'Move the card one column left or right'],
  ['Enter', 'Open the card (drawer or task details)'],
  ['s', 'Start the task'],
  ['r', 'Reply to the agent'],
  ['f', 'Fix it'],
  ['m', 'Merge'],
  ['o', 'Show the workspace in Orca'],
  ['n', 'New task'],
  ['/', 'Search'],
  ['g then a', 'Needs attention'],
  ['u', 'Undo the last move or delete (while its bar shows)'],
  ['?', 'This list']
]

const visibleCards = (column) => [...column.querySelectorAll('.card')].filter((c) => c.offsetParent !== null)
const columns = () => [...document.querySelectorAll('#board .column')].filter((c) => visibleCards(c).length || c.offsetParent !== null)

function focusFirst() {
  for (const col of columns()) {
    const first = visibleCards(col)[0]
    if (first) return first.focus()
  }
}

function step(card, rows, cols) {
  const colEls = columns()
  const col = card.closest('.column')
  const c = colEls.indexOf(col)
  if (rows) {
    const list = visibleCards(col)
    const next = list[list.indexOf(card) + rows]
    if (next) next.focus()
    return
  }
  // Left or right: the nearest column that has cards, at the same height or its last card.
  const row = visibleCards(col).indexOf(card)
  for (let i = c + cols; i >= 0 && i < colEls.length; i += cols) {
    const list = visibleCards(colEls[i])
    if (list.length) return list[Math.min(row, list.length - 1)].focus()
  }
}

const typing = (el) => el?.closest?.('input, textarea, select, [contenteditable="true"]')

/**
 * actions: busy() (a dialog is open), open(card), start(card), reply(card), fix(card),
 * merge(card), openWorkspace(card), move(card, delta), newTask(), search(), attention(), help(),
 * undo() (returns whether there was something to undo).
 */
export function installShortcuts(actions) {
  let pendingG = 0
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
    if (typing(e.target) || actions.busy()) return
    const card = document.activeElement?.closest?.('.card')
    const key = e.key
    const handled = () => e.preventDefault()

    if (pendingG && Date.now() - pendingG < 1000) {
      pendingG = 0
      if (key === 'a') { handled(); return actions.attention() }
    }
    if (key === 'g') { pendingG = Date.now(); return }

    const nav = { j: [1, 0], ArrowDown: [1, 0], k: [-1, 0], ArrowUp: [-1, 0], h: [0, -1], ArrowLeft: [0, -1], l: [0, 1], ArrowRight: [0, 1] }
    if (nav[key]) {
      handled()
      return card ? step(card, ...nav[key]) : focusFirst()
    }
    if (key === '?') { handled(); return actions.help() }
    if (key === 'u' && actions.undo()) return handled()
    if (key === '/') { handled(); return actions.search() }
    if (key === 'n') { handled(); return actions.newTask() }
    if (!card) return
    const perCard = { '[': () => actions.move(card, -1), ']': () => actions.move(card, 1), s: () => actions.start(card), r: () => actions.reply(card), f: () => actions.fix(card), m: () => actions.merge(card), o: () => actions.openWorkspace(card) }
    if (perCard[key]) { handled(); perCard[key]() }
  })
}
