import { $, ago, el, request, showError, store, ui } from './ui.js'
import { canMerge, mergeButton, openMerge } from './dialogs/merge.js'
import { canFix, needsFix, needsRebase, openFix, rebaseIt, rebasing } from './dialogs/fix.js'
import { openStart } from './dialogs/start.js'
import { openDialog } from './dialogs/board-settings.js'
import './dialogs/standup.js'
import './dialogs/release-notes.js'
import './dialogs/stats.js'
import { ATTENTION, renderAttention } from './views/attention.js'
import { belongsTo, columnFor, doneColumn } from '../worker/board-state.mjs'
import { readiness } from '../worker/task-details.mjs'
import { byDueThenPriority } from '../worker/card-meta.mjs'
import { dueBadge } from './card-notes.js'
import { isTaskDrawerOpen, openTaskDrawer } from './task-drawer.js'
import { drawTemplatePicker } from './task-templates.js'
import { closeCardDrawer, openCardDrawer, updateCardDrawer } from './card-drawer.js'
import { ASK_FOR_PR_TEXT, needsPr } from '../worker/review-rules.mjs'
import { attentionItems } from '../worker/attention.mjs'
import { openBlockers } from '../worker/dependencies.mjs'
import { SHORTCUTS, installShortcuts } from './shortcuts.js'
import { QUICK_FILTERS, isArchived, passesFilters, taskFlags, workspaceFlags } from '../worker/filters.mjs'
import './dialogs/backup.js'
import { parseQuickAdd, resolveAfter } from '../worker/quick-add.mjs'
import { findTemplate } from '../worker/templates.mjs'
import { formatTokens } from '../worker/usage.mjs'
import { offerUndo, undoLast } from './undo.js'
import { closable } from './overlay.js'
import { installSearch } from './search.js'
import { clearFeatureFilter, featureFilter, openNewFeature, renderFeatureStrip } from './features.js'

{
  const POLL_MS = 30000
  const NARROW_PX = 560
  const STATUS_LABEL = { working: 'Working', permission: 'Needs you', done: 'Agent done', active: 'Terminal open', inactive: 'Idle', none: 'Idle' }
  const DOTS = { todo: '#8b8b94', 'in-progress': '#f5b83d', 'in-review': '#8fb4ff', testing: '#c08bff', done: '#4ade9b' }


  let data = { boards: [], tasks: [], workspaces: [] }
  let boardId = store.get('board')
  let showArchived = store.get('showArchived') === '1'
  let narrow = false
  const openLanes = new Map()

  // What the dialog and view files reach through `ui`: live state, and the functions they call.
  Object.defineProperties(ui, {
    data: { get: () => data },
    boardId: { get: () => boardId, set: (value) => { boardId = value } }
  })
  Object.assign(ui, {
    load: () => load(),
    act: (name, input) => act(name, input),
    render: () => render(),
    board: () => board(),
    openDrawer: (...args) => openDrawer(...args),
    editTask: (task) => editTask(task)
  })



  // Runs a worker action, then redraws: a tab never hears the worker's redraw notice, and a
  // board that waits for it looks as if the action did nothing.
  async function act(name, input) {
    try {
      await request(name, input)
      showError(null)
      await load()
      return true
    } catch (error) {
      showError(error)
      return false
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


  function visibleCards(b) {
    const q = $('search').value.trim().toLowerCase()
    const project = $('project').value
    const ws = data.workspaces.filter((w) => belongsTo(b, w))
      .filter((w) => !project || w.project === project)
      .filter((w) => !q || `${w.name} ${w.branch ?? ''} ${w.project ?? ''}`.toLowerCase().includes(q))
    const priority = $('priority').value
    const filters = { quick: quickOn, label: $('label').value }
    const inFeature = featureFilter()
    const filtering = quickOn.size > 0 || !!filters.label || !!inFeature
    const tasks = data.tasks.filter((t) => t.boardId === b.id)
      .filter((t) => !project && (!q || t.title.toLowerCase().includes(q)))
      .filter((t) => !priority || (t.priority ?? 'medium') === priority)
      .filter((t) => passesFilters(taskFlags(data, t, data.workspaces), t.labels, filters))
      .filter((t) => !inFeature || inFeature.has(t.id))
    const shownWs = ws.filter((w) => passesFilters(workspaceFlags(b, w), undefined, filters))
      .filter((w) => !inFeature || inFeature.has(w.id))
    // Removed records match no filter, so they show only while nothing is filtered.
    const done = (filtering ? [] : (data.done ?? [])).filter((d) => d.boardId === b.id)
      .filter((d) => !project || d.project === project)
      .filter((d) => !q || `${d.name} ${d.branch} ${d.project}`.toLowerCase().includes(q))
    // Old Done cards hide behind "Show archived"; a search still finds them.
    const doneCol = doneColumn(b)
    const now = Date.now()
    const archived = {
      tasks: tasks.filter((t) => taskColumn(b, t) === doneCol && isArchived(b, t.movedAt, now)),
      ws: shownWs.filter((w) => columnFor(b, w) === doneCol && isArchived(b, b.placedAt?.[w.id], now)),
      done: done.filter((d) => isArchived(b, d.removedAt, now))
    }
    const archivedCount = archived.tasks.length + archived.ws.length + archived.done.length
    if (showArchived || q) return { ws: shownWs, tasks, done, archivedCount }
    const hide = (list, gone) => list.filter((x) => !gone.includes(x))
    return { ws: hide(shownWs, archived.ws), tasks: hide(tasks, archived.tasks), done: hide(done, archived.done), archivedCount }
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
    if (quickOn.size || $('label').value || featureFilter()) {
      const clear = el('button', 'clear', 'Clear filters')
      clear.type = 'button'
      clear.onclick = () => { clearFeatureFilter(); quickOn.clear(); $('label').value = ''; store.set('quick', '[]'); store.set('label', ''); render() }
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
    renderFeatureStrip(b)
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
    // Tokens of this board's live workspaces plus the ones it finished and removed.
    const tokens = mine.reduce((sum, w) => sum + (w.usage?.tokens ?? 0), 0) +
      (data.done ?? []).filter((d) => d.boardId === b.id).reduce((sum, d) => sum + (d.tokens ?? 0), 0)
    const tokenNote = tokens ? ` · ${formatTokens(tokens)} tokens` : ''
    $('summary').textContent = `${mine.length} ${mine.length === 1 ? 'workspace' : 'workspaces'} · ${working} working · ${needs} ${needs === 1 ? 'needs' : 'need'} you` + tokenNote + (data.truncated ? ' · list cut short' : '') + prNote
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
      btn.onclick = (e) => { e.stopPropagation(); void moveTo(b, cardId, kind, b.columns[colIndex + delta].id) }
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

  // The card's dev line. Branch names and candidates come from the remote repo: text only, never HTML.
  function devRow(dev) {
    if (!dev) return null
    let text
    let cls = 'dev'
    if (dev.state === 'on') { text = 'dev ✓'; cls = 'dev on' }
    else if (dev.state === 'stale') {
      cls = 'dev stale'
      text = dev.newCommits === null ? 'dev: new commits' : `dev: ${dev.newCommits} new ${dev.newCommits === 1 ? 'commit' : 'commits'}`
    } else if (dev.state === 'unknown' && dev.problem === 'several') text = `dev branch? ${dev.candidates.join(', ')} — set it in Settings`
    else if (dev.state === 'unknown' && dev.problem === 'none') text = 'no branch ending in dev'
    else return null
    return el('div', `row ${cls}`, text)
  }

  // The card's deploy line. The environment name is the person's own setting: text only.
  function deployRow(deploy) {
    if (!deploy) return null
    const environment = deploy.environment
    const lines = {
      deployed: [`deployed to ${environment}`, 'dev on'],
      pending: [`deploying to ${environment}`, 'dev stale'],
      failed: [`deploy to ${environment} failed`, 'deploy-failed'],
      none: [`not deployed to ${environment} yet`, 'dev']
    }
    const line = lines[deploy.state]
    if (!line) return null
    const row = el('div', `row ${line[1]}`, line[0])
    if (deploy.at) row.title = new Date(deploy.at).toLocaleString()
    return row
  }

  // The default branch after a merge from the board (worker/merge-watch.mjs); none once it is quiet.
  function watchRow(watch) {
    const lines = { watching: ['watching main', 'dev'], green: ['main ✓', 'dev on'], red: ['main red', 'deploy-failed'] }
    const line = lines[watch?.state]
    return line ? el('div', `row ${line[1]}`, line[0]) : null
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


  // No PR yet: opens the drawer with a request for the agent in the reply box, sent on Send.
  function askForPrButton(ws) {
    const button = el('button', null, 'Ask for PR')
    button.type = 'button'
    button.title = 'Ask the agent to push the branch and open a pull request'
    button.onclick = (e) => { e.stopPropagation(); openDrawer(ws, true, ASK_FOR_PR_TEXT) }
    return button
  }


  function rebaseButton(ws, inDrawer = false) {
    const button = el('button', null, 'Rebase it')
    button.type = 'button'
    button.title = 'Start the agent again to update the branch and resolve conflicts'
    button.disabled = rebasing.has(ws.id)
    button.onclick = async (e) => {
      e.stopPropagation()
      if (inDrawer) closeCardDrawer()
      button.disabled = true
      await rebaseIt(ws)
      button.disabled = false
    }
    return button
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
      meta: (id) => data.cardMeta?.[id] ?? { due: '', notes: [] },
      reload: load,
      extraActions: (w) => {
        const buttons = [openButton(w)]
        if (canMerge(w)) buttons.push(mergeButton(w, true))
        if (needsFix(w.pr) && canFix(w)) {
          const fix = el('button', null, 'Fix it')
          fix.type = 'button'
          fix.onclick = () => { closeCardDrawer(); openFix(w) }
          buttons.push(fix)
        }
        if (needsRebase(w.pr) && canFix(w)) buttons.push(rebaseButton(w, true))
        return buttons
      }
    }, focusReply, replyText)
  }

  // A workspace named after its branch reads as "repo" then "branch"; a renamed one keeps its
  // name on top, since that name says something the repo and branch do not.
  function cardLines(w) {
    if (w.project && (!w.name || w.name === w.branch)) return { title: w.project, meta: w.branch ?? '' }
    return { title: w.name, meta: [w.project, w.branch].filter(Boolean).join('\n') }
  }

  function wsCard(b, ws, colIndex) {
    const card = el('article', 'card')
    card.draggable = true
    card.tabIndex = 0
    card.dataset.id = ws.id
    card.dataset.kind = 'ws'
    const top = el('div', 'top')
    const lines = cardLines(ws)
    top.append(el('span', 'name', lines.title))
    if (ws.status?.unread) {
      const u = el('span', 'unread')
      u.setAttribute('aria-label', 'New output')
      top.append(u)
    }
    const meta = el('div', 'meta', lines.meta)
    const row = el('div', 'row')
    const state = ws.status?.state ?? 'none'
    const missingPr = needsPr(ws, columnFor(b, ws))
    row.append(el('span', `chip ${state}`, STATUS_LABEL[state] ?? 'Idle'))
    if (missingPr) row.append(el('span', 'tag nopr', 'No PR yet'))
    if (ws.hostId && ws.hostId !== 'local') row.append(el('span', 'tag', ws.hostId.replace(/^ssh:/, 'SSH · ').replace(/^runtime:/, 'Remote · ')))
    const extra = data.cardMeta?.[ws.id]
    const wDue = extra && columnFor(b, ws) !== doneColumn(b) ? dueBadge(extra.due) : null
    if (wDue) row.append(wDue)
    if (extra?.notes?.length) row.append(noteCount(extra.notes.length))
    if (ws.usage?.tokens) {
      const used = el('span', 'tokens', `${formatTokens(ws.usage.tokens)} tokens`)
      used.title = `${ws.usage.sessions} agent ${ws.usage.sessions === 1 ? 'session' : 'sessions'}, ${ws.usage.messages} messages`
      row.append(used)
    }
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
    if (needsRebase(ws.pr) && canFix(ws)) acts.append(rebaseButton(ws))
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
    const devLine = devRow(ws.dev)
    const deployLine = deployRow(ws.deploy)
    const watchLine = watchRow(ws.watch)
    card.append(...[top, meta, row, prLine, devLine, deployLine, watchLine, acts].filter(Boolean))
    // Clicking a card opens its drawer; buttons on the card stop the click before it gets here.
    card.onclick = () => openDrawer(ws)
    card.onkeydown = (e) => { if (e.key === 'Enter' && e.target === card) openDrawer(ws) }
    return card
  }

  const noteCount = (n) => {
    const tag = el('span', 'tag notes', `${n} ${n === 1 ? 'note' : 'notes'}`)
    tag.title = 'Notes are in the card\'s details'
    return tag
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
    const tDue = taskColumn(b, t) === doneColumn(b) ? null : dueBadge(t.due)
    if (tDue) row.append(tDue)
    if (t.notes?.length) row.append(noteCount(t.notes.length))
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
    del.onclick = (e) => { e.stopPropagation(); void deleteWithUndo('task.delete', { taskId: t.id }, `Deleted task "${t.title}"`, (r) => ['task.restore', { task: r.task }]) }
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
    const lines = cardLines(d)
    top.append(el('span', 'name', lines.title))
    const meta = el('div', 'meta', lines.meta)
    const row = el('div', 'row')
    row.append(el('span', 'chip inactive', 'Removed'))
    if (d.tokens) row.append(el('span', 'tokens', `${formatTokens(d.tokens)} tokens`))
    if (d.notes?.length) {
      const tag = noteCount(d.notes.length)
      tag.title = d.notes.map((n) => n.text).join('\n\n')
      row.append(tag)
    }
    row.append(el('span', 'when', ago(d.removedAt)))
    const acts = el('div', 'acts')
    const del = el('button', 'open', 'Delete')
    del.type = 'button'
    del.setAttribute('aria-label', `Delete the record of ${d.name}`)
    del.onclick = () => { void deleteWithUndo('done.delete', { doneId: d.id }, `Deleted the record of ${d.name}`, (r) => ['done.restore', { record: r.record }]) }
    acts.append(del)
    card.append(top, meta, row, acts)
    return card
  }

  function renderColumns(b) {
    const host = $('board')
    host.textContent = ''
    host.classList.toggle('narrow', narrow)
    const { ws, tasks, done, archivedCount } = visibleCards(b)
    const doneCol = doneColumn(b)
    b.columns.forEach((col, i) => {
      const cards = [
        ...tasks.filter((t) => taskColumn(b, t) === col.id).sort(byDueThenPriority).map((t) => taskCard(b, t, i)),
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
      if (col.id === doneCol && (archivedCount || showArchived)) {
        const toggle = el('button', 'archive-toggle', showArchived ? 'Hide archived' : `Show archived (${archivedCount})`)
        toggle.type = 'button'
        toggle.title = `Done cards older than ${b.archiveAfterDays} days (change it in board settings)`
        toggle.onclick = () => { showArchived = !showArchived; store.set('showArchived', showArchived ? '1' : ''); render() }
        list.append(toggle)
      }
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
    for (const id of ['addTask', 'editBoard', 'standup', 'releaseNotes', 'stats', 'project', 'priority', 'label', 'quick', 'features', 'newFeature']) $(id).hidden = onAttention
    if (onAttention) return renderAttention()
    const b = board()
    if (!b) return
    renderHeader(b)
    renderColumns(b)
  }

  let focusedCardId = null
  $('board').addEventListener('focusin', (e) => { focusedCardId = e.target.closest?.('.card')?.dataset.id ?? focusedCardId })

  // Every card move (drag, the ‹ › buttons, the [ ] keys) goes through here, so each can be undone.
  async function moveTo(b, cardId, kind, col) {
    const task = kind === 'task' ? data.tasks.find((t) => t.id === cardId) : null
    const ws = kind === 'task' ? null : data.workspaces.find((w) => w.id === cardId)
    const from = task ? taskColumn(b, task) : ws ? columnFor(b, ws) : null
    if (!from || from === col) return
    const name = task?.title ?? ws?.name ?? 'card'
    const colName = (id) => b.columns.find((c) => c.id === id)?.name ?? id
    if (!(await act('board.move', { boardId: b.id, cardId, kind, col }))) return
    offerUndo(`Moved ${name} to ${colName(col)}`, () => act('board.move', { boardId: b.id, cardId, kind, col: from }))
  }

  // A delete whose answer holds what was removed; `restore(answer)` names the request that brings it back.
  async function deleteWithUndo(name, input, text, restore) {
    try {
      const answer = await request(name, input)
      showError(null)
      await load()
      const [restoreName, restoreInput] = restore(answer)
      offerUndo(text, () => act(restoreName, restoreInput))
    } catch (error) {
      showError(error)
    }
  }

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
    const b = board()
    if (b) void moveTo(b, dragged.cardId, dragged.kind, col.dataset.col)
  })


  // The cards a task may wait on: the other tasks and the workspaces of its board.
  function blockerChoices(t) {
    const b = data.boards.find((x) => x.id === t.boardId)
    if (!b) return []
    return [
      ...data.tasks.filter((x) => x.boardId === b.id && x.id !== t.id).map((x) => ({ id: x.id, name: x.title, kind: 'task' })),
      ...data.workspaces.filter((w) => belongsTo(b, w)).map((w) => ({ id: w.id, name: w.name, kind: 'workspace' }))
    ]
  }
  const editTask = (t) => {
    openTaskDrawer(t, (fields) => act('task.update', fields), blockerChoices(t), {
      request,
      fail: showError,
      latestNotes: async (id) => { await load(); return data.tasks.find((x) => x.id === id)?.notes ?? [] },
      reload: load
    })
    drawTemplatePicker()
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
  closable('helpDialog', () => { $('helpDialog').hidden = true })
  installShortcuts({
    busy: anyDialogOpen,
    undo: () => undoLast(),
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
      if (target) void moveTo(b, card.dataset.id, card.dataset.kind, target.id)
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
    const none = parsed.template?.toLowerCase() === 'none'
    const template = parsed.template && !none ? findTemplate(data.templates ?? [], parsed.template) : null
    // No tpl: leaves it to the board's default template; tpl:none asks for none. A template
    // decides the priority unless the line gives one; without any, a task is medium.
    const templateId = none ? '' : template?.id
    const usesTemplate = !!template || (!none && !parsed.template && !!b.defaultTemplateId)
    const priority = parsed.priority ?? (usesTemplate ? null : 'medium')
    await act('task.add', { boardId: b.id, title: parsed.title, priority, labels: parsed.labels, blockedBy: ids, templateId: parsed.template && !none && !template ? '' : templateId, due: parsed.due })
    const problems = []
    if (missing.length) problems.push(`no single card matched after:${missing.join(', after:')} (set its blockers in Details)`)
    if (parsed.template && !none && !template) {
      const names = (data.templates ?? []).map((t) => t.name).join(', ')
      problems.push(`no single template matched tpl:${parsed.template} (${names ? `templates: ${names}` : 'none saved yet'})`)
    }
    if (problems.length) showError({ message: `Task added, but ${problems.join('; and ')}.` })
  }

  $('newFeature').onclick = () => openNewFeature()

  // Add a task card: a small inline prompt in the first column.
  $('addTask').onclick = () => {
    const b = board()
    const first = $('board').querySelector('.column .list')
    if (!b || !first) return
    const input = el('input')
    input.placeholder = 'Title, then Enter. Optional: !high #label after:card due:fri tpl:template'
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
  // A search result goes to its board and opens the card. The box is cleared so the card is not
  // filtered out by a word it matched only in its details; a Removed record keeps its name there,
  // so it stays in view even when archived.
  installSearch((r) => {
    if (!data.boards.some((b) => b.id === r.boardId)) return
    boardId = r.boardId
    store.set('board', boardId)
    $('search').value = r.kind === 'removed' ? r.name : ''
    render()
    if (r.kind === 'task') {
      const task = data.tasks.find((t) => t.id === r.id)
      if (task) editTask(task)
    } else if (r.kind === 'workspace') {
      const ws = data.workspaces.find((w) => w.id === r.id)
      if (ws) openDrawer(ws)
    }
  })
  $('project').addEventListener('change', () => { const b = board(); if (b) renderColumns(b) })
  $('priority').addEventListener('change', () => { const b = board(); if (b) renderColumns(b) })
  $('label').addEventListener('change', () => { store.set('label', $('label').value); render() })

  // A media query, not a ResizeObserver: redrawing never feeds back into it.
  const narrowQuery = matchMedia(`(max-width: ${NARROW_PX - 1}px)`)
  narrow = narrowQuery.matches
  narrowQuery.addEventListener('change', () => { narrow = narrowQuery.matches; const b = board(); if (b) renderColumns(b) })

  const reload = () => { if ($('dialog').hidden && $('startDialog').hidden && $('fixDialog').hidden && $('standupDialog').hidden && $('releaseNotesDialog').hidden && $('statsDialog').hidden && $('mergeDialog').hidden && !isTaskDrawerOpen() && !dragged) load() }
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
