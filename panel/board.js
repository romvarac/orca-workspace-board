import { FACTORY_COLUMNS as FACTORY, belongsTo, columnFor, doneColumn, workspaceNameFor } from '../worker/board-state.mjs'
import { DEFAULT_PROMPT_TEMPLATE, byPriority, fillPrompt, readiness } from '../worker/task-details.mjs'
import { isTaskDrawerOpen, openTaskDrawer } from './task-drawer.js'
import { closeCardDrawer, openCardDrawer, updateCardDrawer } from './card-drawer.js'
import { buildFixPrompt, cleanAuthor, cleanBody, cleanPath, makeMarker } from '../worker/fix-prompt.mjs'
import { mergeEligibility } from '../worker/merge-rules.mjs'
import { ASK_FOR_PR_TEXT, needsPr } from '../worker/review-rules.mjs'
import { attentionItems } from '../worker/attention.mjs'
import { openBlockers } from '../worker/dependencies.mjs'
import { SHORTCUTS, installShortcuts } from './shortcuts.js'
import { QUICK_FILTERS, passesFilters, taskFlags, workspaceFlags } from '../worker/filters.mjs'
import { parseQuickAdd, resolveAfter } from '../worker/quick-add.mjs'

{
  const POLL_MS = 30000
  const NARROW_PX = 560
  const STATUS_LABEL = { working: 'Working', permission: 'Needs you', done: 'Agent done', active: 'Terminal open', inactive: 'Idle', none: 'Idle' }
  const DOTS = { todo: '#8b8b94', 'in-progress': '#f5b83d', 'in-review': '#8fb4ff', testing: '#c08bff', done: '#4ade9b' }

  const $ = (id) => document.getElementById(id)
  const el = (tag, cls, text) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (text != null) e.textContent = text
    return e
  }
  const store = {
    get: (k) => { try { return localStorage.getItem(k) } catch { return null } },
    set: (k, v) => { try { localStorage.setItem(k, v) } catch {} }
  }

  let data = { boards: [], tasks: [], workspaces: [] }
  let boardId = store.get('board')
  let narrow = false
  let editing = null
  const openLanes = new Map()

  const request = (name, input, timeoutMs = 15000) => orca.plugin.request(name, input ?? {}, { timeoutMs })
  // Creating a worktree and running a project's setup can take a while.
  const START_TIMEOUT_MS = 120000

  function showError(error) {
    const m = $('msg')
    m.textContent = error ? `${error.message || 'Something went wrong'}${error.code ? ` (${error.code})` : ''}` : ''
    m.hidden = !error
  }

  // Runs a worker action, then redraws: a tab never hears the worker's redraw notice, and a
  // board that waits for it looks as if the action did nothing.
  async function act(name, input) {
    try {
      await request(name, input)
      showError(null)
      await load()
    } catch (error) {
      showError(error)
    }
  }

  async function load() {
    try {
      data = await request('board.snapshot')
      if (boardId !== ATTENTION && !data.boards.some((b) => b.id === boardId)) boardId = data.boards[0]?.id
      showError(null)
      render()
      updateCardDrawer(data.workspaces.find((w) => w.id === drawerId))
    } catch (error) {
      $('summary').textContent = 'Could not load workspaces'
      showError(error)
    }
  }

  const board = () => data.boards.find((b) => b.id === boardId)

  const taskColumn = (b, t) => (b.columns.some((c) => c.id === t.col) ? t.col : b.columns[0].id)

  function ago(ms) {
    if (!ms) return ''
    const min = Math.round((Date.now() - ms) / 60000)
    if (min < 1) return 'now'
    if (min < 60) return `${min}m ago`
    const h = Math.round(min / 60)
    return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
  }

  function visibleCards(b) {
    const q = $('search').value.trim().toLowerCase()
    const project = $('project').value
    const ws = data.workspaces.filter((w) => belongsTo(b, w))
      .filter((w) => !project || w.project === project)
      .filter((w) => !q || `${w.name} ${w.branch ?? ''} ${w.project ?? ''}`.toLowerCase().includes(q))
    const priority = $('priority').value
    const filters = { quick: quickOn, label: $('label').value }
    const filtering = quickOn.size > 0 || !!filters.label
    const tasks = data.tasks.filter((t) => t.boardId === b.id)
      .filter((t) => !project && (!q || t.title.toLowerCase().includes(q)))
      .filter((t) => !priority || (t.priority ?? 'medium') === priority)
      .filter((t) => passesFilters(taskFlags(data, t, data.workspaces), t.labels, filters))
    const shownWs = ws.filter((w) => passesFilters(workspaceFlags(b, w), undefined, filters))
    // Removed records match no filter, so they show only while nothing is filtered.
    const done = (filtering ? [] : (data.done ?? [])).filter((d) => d.boardId === b.id)
      .filter((d) => !project || d.project === project)
      .filter((d) => !q || `${d.name} ${d.branch} ${d.project}`.toLowerCase().includes(q))
    return { ws: shownWs, tasks, done }
  }

  function renderTabs() {
    const nav = $('tabs')
    nav.textContent = ''
    const waiting = attentionItems(data).length
    const attention = el('button', 'attention-tab')
    attention.type = 'button'
    if (boardId === ATTENTION) attention.setAttribute('aria-current', 'page')
    attention.append(el('span', null, 'Needs attention'), el('span', waiting ? 'n hot' : 'n', String(waiting)))
    attention.onclick = () => { boardId = ATTENTION; store.set('board', ATTENTION); render() }
    nav.append(attention)
    for (const b of data.boards) {
      const mine = data.workspaces.filter((w) => belongsTo(b, w))
      const tab = el('button')
      tab.type = 'button'
      if (b.id === boardId) tab.setAttribute('aria-current', 'page')
      tab.append(el('span', null, b.name), el('span', 'n', String(mine.length)))
      if (mine.some((w) => w.status?.state === 'permission')) {
        const dot = el('span', 'alert')
        dot.setAttribute('aria-label', 'An agent needs you')
        tab.append(dot)
      }
      tab.onclick = () => { boardId = b.id; store.set('board', b.id); render() }
      nav.append(tab)
    }
    const add = el('button', 'new', '+ New board')
    add.type = 'button'
    add.onclick = () => openDialog(null)
    nav.append(add)
  }

  // Quick filters (toggles, remembered) and the label filter.
  let quickOn = new Set()
  try { quickOn = new Set(JSON.parse(store.get('quick') || '[]')) } catch {}
  function renderQuick() {
    const bar = $('quick')
    bar.textContent = ''
    for (const f of QUICK_FILTERS) {
      const button = el('button', null, f.label)
      button.type = 'button'
      button.setAttribute('aria-pressed', String(quickOn.has(f.key)))
      button.onclick = () => {
        if (quickOn.has(f.key)) quickOn.delete(f.key)
        else quickOn.add(f.key)
        store.set('quick', JSON.stringify([...quickOn]))
        render()
      }
      bar.append(button)
    }
    if (quickOn.size || $('label').value) {
      const clear = el('button', 'clear', 'Clear filters')
      clear.type = 'button'
      clear.onclick = () => { quickOn.clear(); $('label').value = ''; store.set('quick', '[]'); store.set('label', ''); render() }
      bar.append(clear)
    }
  }
  function fillLabelChoice(b) {
    const sel = $('label')
    const current = sel.value || store.get('label') || ''
    const labels = [...new Set(data.tasks.filter((t) => t.boardId === b.id).flatMap((t) => t.labels ?? []))].sort()
    sel.textContent = ''
    sel.append(new Option('All labels', ''))
    for (const l of labels) sel.append(new Option(`#${l}`, l))
    sel.value = labels.includes(current) ? current : ''
    sel.hidden = !labels.length && !sel.value
  }

  function renderHeader(b) {
    $('boardName').textContent = b.name
    fillLabelChoice(b)
    renderQuick()
    const pilot = data.autopilot?.[b.id]
    const badge = $('pilot')
    badge.hidden = !pilot || pilot.mode === 'off'
    if (pilot && pilot.mode !== 'off') {
      badge.textContent = `${pilot.reason} · ${pilot.today}/${pilot.cap} today`
      badge.className = `pilot ${pilot.mode}`
      badge.title = 'Autopilot starts ready tasks from the first column. Change it in ⋯ Board settings.'
    }
    const mine = data.workspaces.filter((w) => belongsTo(b, w))
    const working = mine.filter((w) => w.status?.state === 'working').length
    const needs = mine.filter((w) => w.status?.state === 'permission').length
    const TOOL_NOTE = { missing: (t) => `install ${t}`, auth: (t) => `run ${t} auth login` }
    const prNote = Object.entries(data.tools ?? {})
      .filter(([, state]) => TOOL_NOTE[state])
      .map(([tool, state]) => ` · ${tool === 'gh' ? 'PR' : 'MR'} status off: ${TOOL_NOTE[state](tool)}`)
      .join('')
    $('summary').textContent = `${mine.length} ${mine.length === 1 ? 'workspace' : 'workspaces'} · ${working} working · ${needs} ${needs === 1 ? 'needs' : 'need'} you` + (data.truncated ? ' · list cut short' : '') + prNote
    const sel = $('project')
    const cur = sel.value
    const projects = [...new Set(mine.map((w) => w.project).filter(Boolean))].sort()
    sel.textContent = ''
    sel.append(new Option('All projects', ''))
    projects.forEach((p) => sel.append(new Option(p, p)))
    sel.value = projects.includes(cur) ? cur : ''
  }

  function moveButtons(b, colIndex, cardId, kind) {
    const wrap = el('div', 'acts')
    const mk = (label, aria, delta) => {
      const btn = el('button', null, label)
      btn.type = 'button'
      btn.setAttribute('aria-label', aria)
      btn.disabled = !b.columns[colIndex + delta]
      btn.onclick = (e) => { e.stopPropagation(); act('board.move', { boardId: b.id, cardId, kind, col: b.columns[colIndex + delta].id }) }
      return btn
    }
    wrap.append(mk('‹', 'Move to previous column', -1), mk('›', 'Move to next column', 1))
    return wrap
  }

  // The card's pull request line: number, review state, CI. The number opens it on GitHub.
  const CHECKS_LABEL = { passing: 'CI passing', failing: 'CI failing', running: 'CI running' }
  function prRow(pr) {
    const row = el('div', 'row pr')
    const isMr = pr.kind === 'MR'
    const link = el('button', 'prlink', isMr ? `MR !${pr.number}` : `PR #${pr.number}`)
    link.type = 'button'
    link.title = isMr ? 'Open on GitLab' : 'Open on GitHub'
    link.disabled = !pr.url || !orca.shell
    link.onclick = (e) => { e.stopPropagation(); orca.shell.openExternal(pr.url).catch(showError) }
    row.append(link, el('span', `prstate ${pr.label.toLowerCase().replace(/\s+/g, '-')}`, pr.label))
    if (CHECKS_LABEL[pr.checks]) row.append(el('span', `ci ${pr.checks}`, CHECKS_LABEL[pr.checks]))
    return row
  }

  // How long a card has sat in its column; middle columns turn amber after a day, red after three.
  const DAY_MS = 86400000
  function inColumn(b, colIndex, since) {
    if (!since) return null
    const middle = colIndex > 0 && colIndex < b.columns.length - 1
    const age = Date.now() - since
    const when = ago(since)
    const span = el('span', 'incol', when === 'now' ? 'just moved' : `in column ${when.replace(' ago', '')}`)
    if (middle && age > 3 * DAY_MS) span.classList.add('stuck')
    else if (middle && age > DAY_MS) span.classList.add('slow')
    span.title = new Date(since).toLocaleString()
    return span
  }

  // Merge from the board: shown for approved requests whose CI is not failing or running.
  const canMerge = (ws) => (!ws.hostId || ws.hostId === 'local') && mergeEligibility(ws.pr).ok
  let merging = null
  function mergeButton(ws, fromDrawer = false) {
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
  function openMerge(ws) {
    merging = ws.id
    const name = `${ws.pr.kind === 'MR' ? 'merge request !' : 'pull request #'}${ws.pr.number}`
    $('mWhat').textContent = `Merge ${name} of ${ws.name}${ws.project ? ` (${ws.project})` : ''} into its base branch?`
    $('mMethod').value = store.get('mergeMethod') || 'squash'
    $('mergeDialog').hidden = false
    $('mMethod').focus()
  }
  const closeMerge = () => { $('mergeDialog').hidden = true; merging = null }
  $('mCancel').onclick = closeMerge
  $('mergeDialog').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMerge() })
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
      await load()
    } catch (error) {
      closeMerge()
      showError(error)
    } finally {
      go.disabled = false
      go.textContent = 'Merge'
    }
  })

  // No PR yet: opens the drawer with a request for the agent in the reply box, sent on Send.
  function askForPrButton(ws) {
    const button = el('button', null, 'Ask for PR')
    button.type = 'button'
    button.title = 'Ask the agent to push the branch and open a pull request'
    button.onclick = (e) => { e.stopPropagation(); openDrawer(ws, true, ASK_FOR_PR_TEXT) }
    return button
  }

  // Needs attention: everything waiting on you across all boards, with the action for each.
  const ATTENTION = '__attention'
  const ACTION_LABEL = { reply: 'Reply', fix: 'Fix it', merge: 'Merge', 'ask-pr': 'Ask for PR', open: 'Open', details: 'Details' }
  function runAction(item, action) {
    if (action === 'details') return editTask(item.task)
    const ws = item.ws
    if (action === 'reply') return openDrawer(ws, true)
    if (action === 'fix') return openFix(ws)
    if (action === 'merge') return openMerge(ws)
    if (action === 'ask-pr') return openDrawer(ws, true, ASK_FOR_PR_TEXT)
    return openDrawer(ws)
  }
  function renderAttention() {
    const q = $('search').value.trim().toLowerCase()
    const items = attentionItems(data).filter((i) => !q || `${i.name} ${i.project}`.toLowerCase().includes(q))
    $('boardName').textContent = 'Needs attention'
    $('summary').textContent = items.length ? `${items.length} ${items.length === 1 ? 'item' : 'items'} across ${data.boards.length} ${data.boards.length === 1 ? 'board' : 'boards'}` : 'Nothing needs you right now.'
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
        button.onclick = () => runAction(item, action)
        acts.append(button)
      }
      li.append(head, meta, why, acts)
      list.append(li)
    }
    if (!items.length) list.append(el('li', 'muted', 'No agent is waiting, no CI is failing, and nothing is stuck.'))
    host.append(list)
  }

  // The workspace drawer: agents, latest output, reply, history.
  let drawerId = null
  function openButton(ws) {
    const open = el('button', 'open primary', 'Open')
    open.type = 'button'
    open.title = 'Show this workspace in Orca'
    open.onclick = (e) => { e.stopPropagation(); act('workspace.open', { workspaceId: ws.id }) }
    return open
  }
  function openDrawer(ws, focusReply = false, replyText = '') {
    drawerId = ws.id
    openCardDrawer(ws, {
      request,
      showError,
      prRow,
      extraActions: (w) => {
        const buttons = [openButton(w)]
        if (canMerge(w)) buttons.push(mergeButton(w, true))
        if (needsFix(w.pr) && canFix(w)) {
          const fix = el('button', null, 'Fix it')
          fix.type = 'button'
          fix.onclick = () => { closeCardDrawer(); openFix(w) }
          buttons.push(fix)
        }
        return buttons
      }
    }, focusReply, replyText)
  }

  function wsCard(b, ws, colIndex) {
    const card = el('article', 'card')
    card.draggable = true
    card.tabIndex = 0
    card.dataset.id = ws.id
    card.dataset.kind = 'ws'
    const top = el('div', 'top')
    top.append(el('span', 'name', ws.name))
    if (ws.status?.unread) {
      const u = el('span', 'unread')
      u.setAttribute('aria-label', 'New output')
      top.append(u)
    }
    const meta = el('div', 'meta', [ws.project, ws.branch].filter(Boolean).join(' · '))
    const row = el('div', 'row')
    const state = ws.status?.state ?? 'none'
    const missingPr = needsPr(ws, columnFor(b, ws))
    row.append(el('span', `chip ${state}`, STATUS_LABEL[state] ?? 'Idle'))
    if (missingPr) row.append(el('span', 'tag nopr', 'No PR yet'))
    if (ws.hostId && ws.hostId !== 'local') row.append(el('span', 'tag', ws.hostId.replace(/^ssh:/, 'SSH · ').replace(/^runtime:/, 'Remote · ')))
    const sat = inColumn(b, colIndex, b.placedAt?.[ws.id])
    if (sat) row.append(sat)
    row.append(el('span', 'when', ago(ws.status?.lastActivityAt)))
    const acts = moveButtons(b, colIndex, ws.id, 'ws')
    const manual = data.boards.filter((x) => x.source.kind === 'manual' && x.id !== b.id)
    if (manual.length) {
      const pick = el('select')
      pick.setAttribute('aria-label', 'Add to a board')
      pick.append(new Option('Add to…', ''))
      manual.forEach((m) => pick.append(new Option(`${m.pinned.includes(ws.id) ? '✓ ' : ''}${m.name}`, m.id)))
      pick.onclick = (e) => e.stopPropagation()
      pick.onchange = () => {
        const m = manual.find((x) => x.id === pick.value)
        if (m) act('board.pin', { boardId: m.id, workspaceId: ws.id, pinned: !m.pinned.includes(ws.id) })
      }
      acts.append(pick)
    }
    if (b.source.kind === 'manual') {
      const rm = el('button', null, 'Remove')
      rm.type = 'button'
      rm.onclick = (e) => { e.stopPropagation(); act('board.pin', { boardId: b.id, workspaceId: ws.id, pinned: false }) }
      acts.append(rm)
    }
    if (needsFix(ws.pr) && canFix(ws)) {
      const fix = el('button', null, 'Fix it')
      fix.type = 'button'
      fix.title = 'Start the agent again with the review comments and failing checks'
      fix.onclick = (e) => { e.stopPropagation(); openFix(ws) }
      acts.append(fix)
    }
    if (canMerge(ws)) acts.append(mergeButton(ws))
    if (needsPr(ws, columnFor(b, ws))) acts.append(askForPrButton(ws))
    if (ws.status?.state === 'permission') {
      const reply = el('button', null, 'Reply')
      reply.type = 'button'
      reply.title = "Answer the agent's question from the board"
      reply.onclick = (e) => { e.stopPropagation(); openDrawer(ws, true) }
      acts.append(reply)
    }
    acts.append(openButton(ws))
    const prLine = ws.pr ? prRow(ws.pr) : null
    card.append(...[top, meta, row, prLine, acts].filter(Boolean))
    // Clicking a card opens its drawer; buttons on the card stop the click before it gets here.
    card.onclick = () => openDrawer(ws)
    card.onkeydown = (e) => { if (e.key === 'Enter' && e.target === card) openDrawer(ws) }
    return card
  }

  function taskCard(b, t, colIndex) {
    const card = el('article', 'card task')
    card.draggable = true
    card.tabIndex = 0
    card.dataset.id = t.id
    card.dataset.kind = 'task'
    const top = el('div', 'top')
    top.append(el('span', 'tag task', 'Task'))
    if (t.priority === 'high' || t.priority === 'low') {
      top.append(el('span', `prio ${t.priority}`, t.priority === 'high' ? 'High' : 'Low'))
    }
    top.append(el('span', 'name', t.title))
    const row = el('div', 'row')
    row.append(el('span', 'chip none', 'No workspace yet'))
    if (b.requireReady && !readiness(t).ready) row.append(el('span', 'tag notready', 'Not ready'))
    const waiting = openBlockers(data, t, data.workspaces)
    if (waiting.length) {
      const tag = el('span', 'tag blocked', `Blocked by ${waiting.length}`)
      tag.title = `Waiting on: ${waiting.map((w) => w.name).join(', ')}`
      row.append(tag)
    }
    for (const l of t.labels ?? []) row.append(el('span', 'label', `#${l}`))
    if (t.checklist?.length) {
      row.append(el('span', 'progress', `${t.checklist.filter((c) => c.done).length}/${t.checklist.length} steps`))
    }
    const sat = inColumn(b, colIndex, t.movedAt)
    if (sat) row.append(sat)
    else row.append(el('span', 'when', ago(t.createdAt)))
    const acts = moveButtons(b, colIndex, t.id, 'task')
    const del = el('button', null, 'Delete')
    del.type = 'button'
    del.onclick = (e) => { e.stopPropagation(); act('task.delete', { taskId: t.id }) }
    const details = el('button', null, 'Details')
    details.type = 'button'
    details.onclick = (e) => { e.stopPropagation(); editTask(t) }
    const start = el('button', 'open primary', 'Start')
    start.type = 'button'
    start.onclick = (e) => { e.stopPropagation(); openStart(b, t) }
    acts.append(del, details, start)
    card.append(top, row, acts)
    card.onclick = () => editTask(t)
    card.onkeydown = (e) => { if (e.key === 'Enter' && e.target === card) editTask(t) }
    return card
  }

  // A workspace that was removed: a record of finished work, not a live card.
  function doneCard(d) {
    const card = el('article', 'card removed')
    card.tabIndex = 0
    const top = el('div', 'top')
    top.append(el('span', 'name', d.name))
    const meta = el('div', 'meta', [d.project, d.branch].filter(Boolean).join(' · '))
    const row = el('div', 'row')
    row.append(el('span', 'chip inactive', 'Removed'), el('span', 'when', ago(d.removedAt)))
    const acts = el('div', 'acts')
    const del = el('button', 'open', 'Delete')
    del.type = 'button'
    del.setAttribute('aria-label', `Delete the record of ${d.name}`)
    del.onclick = () => act('done.delete', { doneId: d.id })
    acts.append(del)
    card.append(top, meta, row, acts)
    return card
  }

  function renderColumns(b) {
    const host = $('board')
    host.textContent = ''
    host.classList.toggle('narrow', narrow)
    const { ws, tasks, done } = visibleCards(b)
    const doneCol = doneColumn(b)
    b.columns.forEach((col, i) => {
      const cards = [
        ...tasks.filter((t) => taskColumn(b, t) === col.id).sort(byPriority).map((t) => taskCard(b, t, i)),
        ...ws.filter((w) => columnFor(b, w) === col.id)
          .sort((x, y) => (y.status?.lastActivityAt ?? 0) - (x.status?.lastActivityAt ?? 0))
          .map((w) => wsCard(b, w, i)),
        ...(col.id === doneCol ? [...done].sort((x, y) => y.removedAt - x.removedAt).map(doneCard) : [])
      ]
      const box = el(narrow ? 'details' : 'section', 'column')
      const head = el(narrow ? 'summary' : 'div', 'head')
      const dot = el('span', 'dot')
      dot.style.background = DOTS[col.id] ?? '#8b8b94'
      const n = el('span', 'n', col.limit ? `${cards.length} / ${col.limit}` : String(cards.length))
      if (col.limit && cards.length > col.limit) n.classList.add('over')
      head.append(dot, el('span', null, col.name), n)
      box.append(head)
      if (narrow) {
        const key = `${b.id}:${col.id}`
        box.open = openLanes.get(key) ?? (cards.length > 0 && col.id !== 'done')
        box.ontoggle = () => openLanes.set(key, box.open)
      }
      const list = el('div', 'list')
      if (cards.length) list.append(...cards)
      else list.append(el('div', 'empty', 'Drop cards here'))
      box.append(list)
      box.dataset.col = col.id
      box.setAttribute('aria-label', col.name)
      host.append(box)
    })
    // A redraw replaces every card, dropping focus to the page; put it back on the card that had it.
    // Only then: if the person moved to the search box or a dialog, leave their focus alone.
    const lost = !document.activeElement || document.activeElement === document.body
    if (focusedCardId && lost) host.querySelector(`.card[data-id="${CSS.escape(focusedCardId)}"]`)?.focus({ preventScroll: true })
  }

  function render() {
    renderTabs()
    const onAttention = boardId === ATTENTION
    for (const id of ['addTask', 'editBoard', 'standup', 'project', 'priority', 'label', 'quick']) $(id).hidden = onAttention
    if (onAttention) return renderAttention()
    const b = board()
    if (!b) return
    renderHeader(b)
    renderColumns(b)
  }

  let focusedCardId = null
  $('board').addEventListener('focusin', (e) => { focusedCardId = e.target.closest?.('.card')?.dataset.id ?? focusedCardId })

  // Drag and drop between columns.
  let dragged = null
  $('board').addEventListener('dragstart', (e) => {
    const card = e.target.closest?.('.card')
    if (!card) return
    dragged = { cardId: card.dataset.id, kind: card.dataset.kind }
    card.classList.add('dragging')
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', card.dataset.id)
  })
  $('board').addEventListener('dragend', (e) => {
    e.target.closest?.('.card')?.classList.remove('dragging')
    document.querySelectorAll('.over-target').forEach((c) => c.classList.remove('over-target'))
    dragged = null
  })
  $('board').addEventListener('dragover', (e) => {
    const col = e.target.closest?.('.column')
    if (!col || !dragged) return
    e.preventDefault()
    document.querySelectorAll('.over-target').forEach((c) => c !== col && c.classList.remove('over-target'))
    col.classList.add('over-target')
  })
  $('board').addEventListener('drop', (e) => {
    const col = e.target.closest?.('.column')
    if (!col || !dragged) return
    e.preventDefault()
    act('board.move', { boardId, ...dragged, col: col.dataset.col })
  })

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

  function openDialog(b) {
    editing = b
    $('dlgTitle').textContent = b ? 'Board settings' : 'New board'
    $('fName').value = b?.name ?? ''
    const kind = b?.source.kind ?? 'prefix'
    document.querySelectorAll('input[name=src]').forEach((r) => { r.checked = r.value === kind })
    $('fPrefix').value = b?.source.prefix ?? ''
    const chosen = new Set(b?.source.projects ?? [])
    const box = $('fProjects')
    box.textContent = ''
    const projects = [...new Set(data.workspaces.map((w) => w.project).filter(Boolean))].sort()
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
    $('fAuto').checked = b?.autoReview ?? true
    $('fStart').checked = b?.autoStart ?? true
    $('fDone').checked = b?.autoDone ?? true
    $('fMerged').checked = b?.autoMerged ?? true
    $('fReady').checked = b?.requireReady ?? true
    $('fAgent').value = b?.defaultAgent ?? ''
    $('fOpen').checked = b?.defaultOpen ?? false
    $('fAutopilot').checked = b?.autopilot ?? false
    $('fCap').value = String(b?.autopilotCap ?? 5)
    $('fGate').value = String(b?.reviewGate ?? 0)
    $('fReviewers').value = (b?.reviewers ?? []).join(', ')
    fillProjectChoice($('fProject'), b?.defaultProjectId ?? '', 'Ask each time')
    $('fTemplate').value = b?.promptTemplate ?? DEFAULT_PROMPT_TEMPLATE
    $('fDelete').hidden = !b || data.boards.length <= 1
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
      requireReady: $('fReady').checked,
      defaultProjectId: $('fProject').value,
      defaultAgent: $('fAgent').value,
      defaultOpen: $('fOpen').checked,
      autopilot: $('fAutopilot').checked,
      autopilotCap: Number.parseInt($('fCap').value, 10) || 5,
      reviewGate: Math.max(0, Number.parseInt($('fGate').value, 10) || 0),
      reviewers: $('fReviewers').value,
      promptTemplate: $('fTemplate').value
    }
    try {
      const res = await request('board.save', { board: input, boardId: editing?.id })
      boardId = res.boardId
      store.set('board', boardId)
      closeDialog()
      await load()
    } catch (error) {
      showError(error)
    }
  })
  $('fCancel').onclick = closeDialog
  $('fDelete').onclick = async () => {
    if (!editing) return
    const id = editing.id
    closeDialog()
    await act('board.delete', { boardId: id })
  }
  $('dialog').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDialog() })
  $('editBoard').onclick = () => { const b = board(); if (b) openDialog(b) }

  // The cards a task may wait on: the other tasks and the workspaces of its board.
  function blockerChoices(t) {
    const b = data.boards.find((x) => x.id === t.boardId)
    if (!b) return []
    return [
      ...data.tasks.filter((x) => x.boardId === b.id && x.id !== t.id).map((x) => ({ id: x.id, name: x.title, kind: 'task' })),
      ...data.workspaces.filter((w) => belongsTo(b, w)).map((w) => ({ id: w.id, name: w.name, kind: 'workspace' }))
    ]
  }
  const editTask = (t) => openTaskDrawer(t, (fields) => act('task.update', fields), blockerChoices(t))

  // Fix it: start the agent again in a workspace with what reviewers and CI said.
  const FIX_LABELS = new Set(['Changes requested', 'Open threads', 'Conflicts'])
  const needsFix = (pr) => pr?.state === 'OPEN' && (pr.checks === 'failing' || FIX_LABELS.has(pr.label))
  const canFix = (ws) => !ws.hostId || ws.hostId === 'local'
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

  async function openFix(ws) {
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
  $('fixDialog').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeFix() })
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
      await load()
    } catch (error) {
      showError(error)
    } finally {
      go.disabled = false
      go.textContent = 'Start'
    }
  })

  // Start a task: a new workspace with an agent working on the task.
  let starting = null
  async function openStart(b, t) {
    starting = { boardId: b.id, taskId: t.id }
    $('startTask').textContent = t.title
    $('sName').value = workspaceNameFor(t.title)
    $('sPrompt').value = fillPrompt(b.promptTemplate, t)
    const { ready, missing } = readiness(t)
    const waiting = openBlockers(data, t, data.workspaces)
    const reasons = [
      ...(b.requireReady && !ready ? [`Not ready: add ${missing.join(' and ')} in Details first.`] : []),
      ...(waiting.length ? [`Blocked by ${waiting.map((w) => w.name).join(', ')}: finish ${waiting.length === 1 ? 'it' : 'them'} first.`] : [])
    ]
    $('sNotReady').hidden = !reasons.length
    $('sNotReady').textContent = reasons.join(' ')
    $('sGo').disabled = reasons.length > 0
    const agent = b.defaultAgent || store.get('startAgent')
    if (agent) $('sAgent').value = agent
    $('sOpen').checked = b.defaultOpen === true
    const sel = $('sProject')
    sel.textContent = ''
    sel.append(new Option('Loading projects…', ''))
    $('startDialog').hidden = false
    $('sProject').focus()
    try {
      const { projects } = await request('projects.list')
      sel.textContent = ''
      if (!projects.length) sel.append(new Option('No Git projects in Orca yet', ''))
      for (const p of projects) sel.append(new Option(p.hostId && p.hostId !== 'local' ? `${p.name} (${p.hostId})` : p.name, p.id))
      const preferred = b.defaultProjectId || store.get('startProject')
      if (projects.some((p) => p.id === preferred)) sel.value = preferred
    } catch (error) {
      sel.textContent = ''
      sel.append(new Option('Could not load projects', ''))
      showError(error)
    }
  }
  const closeStart = () => { $('startDialog').hidden = true; starting = null }
  $('sCancel').onclick = closeStart
  $('startDialog').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeStart() })
  $('startForm').addEventListener('submit', async (e) => {
    e.preventDefault()
    if (!starting || !$('sProject').value) return
    const go = $('sGo')
    go.disabled = true
    go.textContent = 'Starting…'
    store.set('startAgent', $('sAgent').value)
    store.set('startProject', $('sProject').value)
    try {
      await request('task.start', {
        ...starting,
        projectId: $('sProject').value,
        agent: $('sAgent').value,
        name: $('sName').value,
        prompt: $('sPrompt').value,
        open: $('sOpen').checked
      }, START_TIMEOUT_MS)
      closeStart()
      showError(null)
      await load()
    } catch (error) {
      showError(error)
    } finally {
      go.disabled = false
      go.textContent = 'Start'
    }
  })

  // Standup summary: built by the worker from card history, copied as plain text.
  async function loadStandup() {
    const b = board()
    if (!b) return
    $('suText').value = 'Building…'
    $('suCopied').textContent = ''
    try {
      const { text } = await request('board.standup', { boardId: b.id, hours: Number($('suPeriod').value) })
      $('suText').value = text
    } catch (error) {
      $('suText').value = ''
      showError(error)
    }
  }
  $('standup').onclick = () => { $('standupDialog').hidden = false; void loadStandup(); $('suPeriod').focus() }
  $('suPeriod').onchange = () => { void loadStandup() }
  $('suClose').onclick = () => { $('standupDialog').hidden = true }
  $('standupDialog').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('standupDialog').hidden = true })
  $('suCopy').onclick = async () => {
    const text = $('suText')
    text.focus()
    text.select()
    // The panel frame may refuse the clipboard API; selecting first lets Cmd/Ctrl+C work anyway.
    let copied = false
    try {
      await navigator.clipboard.writeText(text.value)
      copied = true
    } catch {
      try { copied = document.execCommand('copy') } catch {}
    }
    $('suCopied').textContent = copied ? 'Copied.' : 'Selected: press Cmd+C (Ctrl+C) to copy.'
  }

  // Keyboard shortcuts: act on the focused card. The card element names its id and kind.
  const cardData = (card) => card.dataset.kind === 'task'
    ? { task: data.tasks.find((x) => x.id === card.dataset.id) }
    : { ws: data.workspaces.find((x) => x.id === card.dataset.id) }
  const anyDialogOpen = () => [...document.querySelectorAll('.overlay')].some((o) => !o.hidden)
  function showHelp() {
    const body = $('hKeys')
    if (!body.children.length) {
      for (const [keys, what] of SHORTCUTS) {
        const tr = el('tr')
        tr.append(el('td', 'k', keys), el('td', null, what))
        body.append(tr)
      }
    }
    $('helpDialog').hidden = false
    $('hClose').focus()
  }
  $('keysHelp').onclick = showHelp
  $('hClose').onclick = () => { $('helpDialog').hidden = true }
  $('helpDialog').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('helpDialog').hidden = true })
  installShortcuts({
    busy: anyDialogOpen,
    help: showHelp,
    search: () => $('search').focus(),
    newTask: () => { if (boardId !== ATTENTION) $('addTask').click() },
    attention: () => { boardId = ATTENTION; store.set('board', ATTENTION); render() },
    open: (card) => card.click(),
    start: (card) => { const { task } = cardData(card); const b = board(); if (task && b) openStart(b, task) },
    reply: (card) => { const { ws } = cardData(card); if (ws) openDrawer(ws, true) },
    fix: (card) => { const { ws } = cardData(card); if (ws && needsFix(ws.pr) && canFix(ws)) openFix(ws) },
    merge: (card) => { const { ws } = cardData(card); if (ws && canMerge(ws)) openMerge(ws) },
    openWorkspace: (card) => { const { ws } = cardData(card); if (ws) act('workspace.open', { workspaceId: ws.id }) },
    move: (card, delta) => {
      const b = board()
      const i = b?.columns.findIndex((c) => c.id === card.closest('.column')?.dataset.col) ?? -1
      const target = b?.columns[i + delta]
      if (target) act('board.move', { boardId: b.id, cardId: card.dataset.id, kind: card.dataset.kind, col: target.id })
    }
  })

  // Quick add: "Fix login !high #bug after:build-api" sets priority, labels and blockers too.
  async function quickAdd(b, line) {
    const parsed = parseQuickAdd(line)
    if (!parsed.title) return showError({ message: 'A task needs a title, not only !priority, #labels or after:' })
    const choices = [
      ...data.tasks.filter((x) => x.boardId === b.id).map((x) => ({ id: x.id, name: x.title })),
      ...data.workspaces.filter((w) => belongsTo(b, w)).map((w) => ({ id: w.id, name: w.name }))
    ]
    const { ids, missing } = resolveAfter(parsed.after, choices)
    await act('task.add', { boardId: b.id, title: parsed.title, priority: parsed.priority ?? 'medium', labels: parsed.labels, blockedBy: ids })
    if (missing.length) {
      showError({ message: `Task added, but no single card matched after:${missing.join(', after:')}. Set its blockers in Details.` })
    }
  }

  // Add a task card: a small inline prompt in the first column.
  $('addTask').onclick = () => {
    const b = board()
    const first = $('board').querySelector('.column .list')
    if (!b || !first) return
    const input = el('input')
    input.placeholder = 'Title, then Enter. Optional: !high #label after:card-name'
    input.setAttribute('aria-label', 'New task title')
    input.maxLength = 200
    first.prepend(input)
    input.focus()
    input.onkeydown = (e) => {
      if (e.key === 'Enter' && input.value.trim()) {
        // Take the text and drop the box at once, so a second Enter cannot add the task twice.
        const line = input.value
        input.remove()
        void quickAdd(b, line)
      }
      if (e.key === 'Escape') input.remove()
    }
  }

  $('search').addEventListener('input', () => { if (boardId === ATTENTION) return renderAttention(); const b = board(); if (b) renderColumns(b) })
  $('project').addEventListener('change', () => { const b = board(); if (b) renderColumns(b) })
  $('priority').addEventListener('change', () => { const b = board(); if (b) renderColumns(b) })
  $('label').addEventListener('change', () => { store.set('label', $('label').value); render() })

  // A media query, not a ResizeObserver: redrawing never feeds back into it.
  const narrowQuery = matchMedia(`(max-width: ${NARROW_PX - 1}px)`)
  narrow = narrowQuery.matches
  narrowQuery.addEventListener('change', () => { narrow = narrowQuery.matches; const b = board(); if (b) renderColumns(b) })

  const reload = () => { if ($('dialog').hidden && $('startDialog').hidden && $('fixDialog').hidden && $('standupDialog').hidden && $('mergeDialog').hidden && !isTaskDrawerOpen() && !dragged) load() }
  orca.plugin.on('board.changed', reload)

  // In a tab the page is a custom editor for an .orcaboard file. The file only opens the board
  // (boards live in plugin storage), but Orca expects the editor to ask for its document.
  // The worker's redraw posts reach sidebar panels only, so a tab follows the events itself.
  if ('document' in orca) {
    document.body.classList.add('tab')
    orca.document.get().catch((error) => showError(error))
    let pending = null
    const soon = () => { clearTimeout(pending); pending = setTimeout(reload, 500) }
    for (const event of ['agent.status.changed', 'workspace.created', 'workspace.removed']) {
      orca.on(event, soon)
    }
  }

  setInterval(reload, POLL_MS)
  load()
}
