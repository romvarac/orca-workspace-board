// What the board's panel files share: DOM and storage helpers, the worker request, the error line,
// and `ui`, which board.js fills with the live state (data, boardId) and the functions other files
// call (load, act, render, board, openDrawer, editTask).

export const $ = (id) => document.getElementById(id)
export const el = (tag, cls, text) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text != null) e.textContent = text
  return e
}
export const store = {
  get: (k) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k, v) => { try { localStorage.setItem(k, v) } catch {} }
}

export const request = (name, input, timeoutMs = 15000) => orca.plugin.request(name, input ?? {}, { timeoutMs })
// Creating a worktree and running a project's setup can take a while.
export const START_TIMEOUT_MS = 120000

export function showError(error) {
  const m = $('msg')
  m.textContent = error ? `${error.message || 'Something went wrong'}${error.code ? ` (${error.code})` : ''}` : ''
  m.hidden = !error
}

export function ago(ms) {
  if (!ms) return ''
  const min = Math.round((Date.now() - ms) / 60000)
  if (min < 1) return 'now'
  if (min < 60) return `${min}m ago`
  const h = Math.round(min / 60)
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}

export const ui = {}
