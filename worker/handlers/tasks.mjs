// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// Boards and tasks: moving cards, board settings, task create/edit/delete, the standup, card
// history, and opening a workspace.
import { MAX_BOARDS, MAX_TASKS, cleanTaskTitle, makeBoard, moveCard, newId, normalizeState, STORE_KEY } from '../board-state.mjs'
import { cleanTaskDetails } from '../task-details.mjs'
import { addEntry } from '../activity.mjs'
import { buildStandup } from '../standup.mjs'
import { buildStats } from '../stats.mjs'
import { buildReleaseNotes } from '../release-notes.mjs'
import { searchCards } from '../search.mjs'
import { MAX_TEMPLATES, applyTemplate, describeRepeat, dueRepeats, makeTemplate } from '../templates.mjs'
import { localDay } from '../backup.mjs'
import { MAX_CARD_META, MAX_NOTES, NOTE_MAX, cleanDue } from '../card-meta.mjs'
import { cleanBlockedBy, wouldCycle } from '../dependencies.mjs'
import { cleanLabels } from '../filters.mjs'

/** Adds a task to the first column of `board`, filled from `template` when there is one. */
export function createTask(state, board, title, template, { priority, labels, blockedBy } = {}) {
  const from = template ? applyTemplate(template, { priority: priority ?? undefined, labels }) : { priority, labels }
  const id = newId('task')
  const task = {
    id,
    boardId: board.id,
    title,
    col: board.columns[0].id,
    createdAt: Date.now(),
    movedAt: Date.now(),
    ...cleanTaskDetails(from),
    labels: cleanLabels(from.labels),
    // A new task cannot be part of a circle: nothing waits on it yet.
    blockedBy: cleanBlockedBy(blockedBy, id),
    due: '',
    notes: []
  }
  state.tasks.push(task)
  return task
}

export function installTaskHandlers(ctx) {
  const { orca, withState, findBoard, hasColumn, prCache } = ctx

  orca.panels.handle('board.move', ({ boardId, cardId, kind, col }) =>
    withState((state) => {
      const board = findBoard(state, boardId)
      if (!hasColumn(board, col)) throw Object.assign(new Error('Unknown column'), { code: 'invalid_params' })
      if (kind === 'task') {
        const task = state.tasks.find((t) => t.id === cardId && t.boardId === boardId)
        if (task && task.col !== col) {
          task.col = col
          task.movedAt = Date.now()
          addEntry(state, task.id, `Moved to ${board.columns.find((c) => c.id === col)?.name ?? col}`, Date.now(), 'moved', col, board.id)
        }
      } else if (typeof cardId === 'string') {
        moveCard(state, board, cardId, col)
      }
      return { ok: true }
    })
  )

  orca.panels.handle('board.save', ({ board: input, boardId }) =>
    withState((state) => {
      if (boardId) {
        const index = state.boards.findIndex((b) => b.id === boardId)
        if (index < 0) throw Object.assign(new Error('That board no longer exists'), { code: 'conflict' })
        state.boards[index] = makeBoard(input, state.boards[index])
        // Saving settings (say, a fixed default project) lifts a pause from a failed start.
        state.boards[index].autopilotPauseUntil = 0
        return { boardId }
      }
      if (state.boards.length >= MAX_BOARDS) {
        throw Object.assign(new Error(`At most ${MAX_BOARDS} boards`), { code: 'invalid_params' })
      }
      const board = makeBoard(input)
      state.boards.push(board)
      return { boardId: board.id }
    })
  )

  orca.panels.handle('board.delete', ({ boardId }) =>
    withState((state) => {
      if (state.boards.length <= 1) throw Object.assign(new Error('Keep at least one board'), { code: 'invalid_params' })
      state.boards = state.boards.filter((b) => b.id !== boardId)
      state.tasks = state.tasks.filter((t) => t.boardId !== boardId)
      return { ok: true }
    })
  )

  orca.panels.handle('board.pin', ({ boardId, workspaceId, pinned }) =>
    withState((state) => {
      const board = findBoard(state, boardId)
      board.pinned = board.pinned.filter((id) => id !== workspaceId)
      if (pinned && typeof workspaceId === 'string') board.pinned.push(workspaceId)
      return { ok: true }
    })
  )

  // A new task; quick add may also give its priority, labels and blockers.
  // A template, when given, fills in the details; the priority and labels given here win or add on.
  orca.panels.handle('task.add', ({ boardId, title, priority, labels, blockedBy, templateId, due }) =>
    withState((state) => {
      const board = findBoard(state, boardId)
      const clean = cleanTaskTitle(title)
      if (!clean) throw Object.assign(new Error('A task needs a title'), { code: 'invalid_params' })
      if (state.tasks.length >= MAX_TASKS) throw Object.assign(new Error(`At most ${MAX_TASKS} tasks`), { code: 'invalid_params' })
      // No templateId: the board's default template, if it still exists. '' asks for none.
      const wanted = templateId === undefined ? board.defaultTemplateId : templateId
      const template = wanted ? state.templates.find((t) => t.id === wanted) ?? null : null
      if (templateId && !template) throw Object.assign(new Error('That template no longer exists'), { code: 'conflict' })
      const task = createTask(state, board, clean, template, { priority, labels, blockedBy })
      task.due = cleanDue(due)
      addEntry(state, task.id, template ? `Task created from template "${template.name}"` : 'Task created', Date.now(), 'created')
      return { ok: true, taskId: task.id }
    })
  )

  // Split a task: each open (unticked) checklist step of the stored task becomes its own task in
  // the first column, with the same priority, labels and due date. With `chain`, each new task
  // waits for the one before. The open steps leave the original; ticked steps stay. Steps are
  // taken from storage, not matched by text, so repeated or re-spaced steps cannot go astray.
  orca.panels.handle('task.split', ({ taskId, chain }) =>
    withState((state) => {
      const task = state.tasks.find((t) => t.id === taskId)
      if (!task) throw Object.assign(new Error('That task no longer exists'), { code: 'conflict' })
      const picked = task.checklist.filter((c) => !c.done)
      if (!picked.length) throw Object.assign(new Error('This task has no open checklist steps to split off'), { code: 'invalid_params' })
      if (state.tasks.length + picked.length > MAX_TASKS) throw Object.assign(new Error(`At most ${MAX_TASKS} tasks`), { code: 'invalid_params' })
      const board = findBoard(state, task.boardId)
      const made = []
      for (const step of picked) {
        const before = made.at(-1)
        const next = createTask(state, board, cleanTaskTitle(step.text), null, {
          priority: task.priority,
          labels: task.labels,
          blockedBy: chain && before ? [before.id] : []
        })
        next.due = task.due
        addEntry(state, next.id, `Split from "${task.title}"`, Date.now(), 'created')
        made.push(next)
      }
      task.checklist = task.checklist.filter((c) => c.done)
      addEntry(state, task.id, `Split ${made.length} ${made.length === 1 ? 'step' : 'steps'} into tasks${chain ? ', each waiting for the one before' : ''}`, Date.now(), 'edited')
      return { ok: true, taskIds: made.map((t) => t.id) }
    })
  )

  // Notes and due dates work on any card: a task keeps them, a workspace keeps them in cardMeta.
  const metaOf = (state, cardId) => {
    const task = state.tasks.find((t) => t.id === cardId)
    if (task) return task
    if (!ctx.lastList.some((w) => w.id === cardId)) throw Object.assign(new Error('That card no longer exists'), { code: 'conflict' })
    if (!state.cardMeta[cardId] && Object.keys(state.cardMeta).length >= MAX_CARD_META) {
      throw Object.assign(new Error('Too many cards with notes or due dates'), { code: 'invalid_params' })
    }
    return (state.cardMeta[cardId] ??= { due: '', notes: [] })
  }
  const tidyMeta = (state, cardId) => {
    const meta = state.cardMeta[cardId]
    if (meta && !meta.due && !meta.notes.length) delete state.cardMeta[cardId]
  }

  orca.panels.handle('card.note', ({ cardId, text }) =>
    withState((state) => {
      const clean = String(text ?? '').trim().slice(0, NOTE_MAX)
      if (!clean) throw Object.assign(new Error('A note needs some text'), { code: 'invalid_params' })
      const meta = metaOf(state, cardId)
      meta.notes = [...meta.notes, { id: newId('note'), text: clean, at: Date.now() }].slice(-MAX_NOTES)
      addEntry(state, cardId, `Note: ${clean.length > 80 ? `${clean.slice(0, 79)}…` : clean}`, Date.now(), 'note')
      return { ok: true }
    })
  )

  orca.panels.handle('card.noteDelete', ({ cardId, noteId }) =>
    withState((state) => {
      const meta = metaOf(state, cardId)
      meta.notes = meta.notes.filter((n) => n.id !== noteId)
      tidyMeta(state, cardId)
      return { ok: true }
    })
  )

  orca.panels.handle('card.due', ({ cardId, due }) =>
    withState((state) => {
      const meta = metaOf(state, cardId)
      meta.due = cleanDue(due)
      tidyMeta(state, cardId)
      addEntry(state, cardId, meta.due ? `Due date set to ${meta.due}` : 'Due date removed', Date.now(), 'edited')
      return { ok: true }
    })
  )

  // Task templates, shared by all boards: saving one with a name already used replaces it.
  orca.panels.handle('template.save', ({ template: input }) =>
    withState((state) => {
      const existing = state.templates.find((t) => t.name.toLowerCase() === String(input?.name ?? '').trim().toLowerCase())
      const template = makeTemplate({ ...input, lastRun: existing?.lastRun ?? '' }, existing?.id ?? newId('tpl'))
      if (!template) throw Object.assign(new Error('A template needs a name'), { code: 'invalid_params' })
      if (!existing && state.templates.length >= MAX_TEMPLATES) throw Object.assign(new Error(`At most ${MAX_TEMPLATES} templates`), { code: 'invalid_params' })
      state.templates = existing ? state.templates.map((t) => (t.id === existing.id ? template : t)) : [...state.templates, template]
      return { ok: true, templateId: template.id, replaced: !!existing }
    })
  )

  orca.panels.handle('template.delete', ({ templateId }) =>
    withState((state) => {
      state.templates = state.templates.filter((t) => t.id !== templateId)
      return { ok: true }
    })
  )

  // Deletes return what they removed, so the panel can offer Undo with the restore requests below.
  orca.panels.handle('done.delete', ({ doneId }) =>
    withState((state) => {
      const record = state.done.find((d) => d.id === doneId) ?? null
      state.done = state.done.filter((d) => d.id !== doneId)
      return { ok: true, record }
    })
  )

  orca.panels.handle('done.restore', ({ record }) =>
    withState((state) => {
      // Cleaned the way storage is, and only onto a board that still exists.
      const [clean] = normalizeState({ boards: state.boards, done: [record] }).done
      if (!clean) throw Object.assign(new Error('Nothing to restore'), { code: 'invalid_params' })
      if (!state.done.some((d) => d.id === clean.id)) state.done.push(clean)
      return { ok: true }
    })
  )

  orca.panels.handle('task.update', ({ taskId, title, blockedBy, labels, due, ...details }) =>
    withState((state) => {
      const task = state.tasks.find((t) => t.id === taskId)
      if (!task) throw Object.assign(new Error('That task no longer exists'), { code: 'conflict' })
      if (blockedBy !== undefined) {
        const clean = cleanBlockedBy(blockedBy, task.id)
        if (wouldCycle(state.tasks, task.id, clean)) {
          throw Object.assign(new Error('Those blockers would make tasks wait on each other in a circle'), { code: 'conflict' })
        }
        task.blockedBy = clean
      }
      if (labels !== undefined) task.labels = cleanLabels(labels)
      if (due !== undefined) task.due = cleanDue(due)
      const cleanTitle = cleanTaskTitle(title)
      if (cleanTitle) task.title = cleanTitle
      Object.assign(task, cleanTaskDetails(details))
      addEntry(state, task.id, 'Details edited', Date.now(), 'edited')
      return { ok: true }
    })
  )

  orca.panels.handle('task.delete', ({ taskId }) =>
    withState((state) => {
      const task = state.tasks.find((t) => t.id === taskId) ?? null
      state.tasks = state.tasks.filter((t) => t.id !== taskId)
      return { ok: true, task }
    })
  )

  orca.panels.handle('task.restore', ({ task }) =>
    withState((state) => {
      const [clean] = normalizeState({ boards: state.boards, tasks: [task] }).tasks
      if (!clean) throw Object.assign(new Error('Nothing to restore, or its board is gone'), { code: 'invalid_params' })
      if (state.tasks.length >= MAX_TASKS) throw Object.assign(new Error(`At most ${MAX_TASKS} tasks`), { code: 'invalid_params' })
      if (!state.tasks.some((t) => t.id === clean.id)) {
        state.tasks.push(clean)
        addEntry(state, clean.id, 'Restored after delete', Date.now(), 'restored')
      }
      return { ok: true }
    })
  )

  orca.panels.handle('projects.list', async () => {
    const { projects } = await orca.host.call('project.list', {})
    return { projects: projects.filter((p) => p.kind === 'git' && !p.hidden).map((p) => ({ id: p.id, name: p.name, hostId: p.hostId })) }
  })

  const STANDUP_HOURS = new Set([24, 72, 168])
  orca.panels.handle('board.standup', async ({ boardId, hours }) => {
    const state = normalizeState(await orca.storage.get(STORE_KEY))
    const board = findBoard(state, boardId)
    const period = STANDUP_HOURS.has(hours) ? hours : 24
    const withPr = ctx.lastList.map((w) => ({ ...w, pr: prCache.get(w.id)?.pr ?? null }))
    return { text: buildStandup(state, board, withPr, period) }
  })

  const MAX_NOTES_DAYS = 366
  const parseDay = (value) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''))
    const date = m && new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    if (!date || localDay(date.getTime()) !== value) throw Object.assign(new Error('Dates look like 2026-12-18'), { code: 'invalid_params' })
    return date
  }
  orca.panels.handle('board.releaseNotes', async ({ boardId, from, to }) => {
    const first = parseDay(from)
    const last = parseDay(to)
    if (first > last) throw Object.assign(new Error('The first day must not be after the last day'), { code: 'invalid_params' })
    const end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1)
    if (Math.round((end - first) / 86400000) > MAX_NOTES_DAYS) throw Object.assign(new Error(`Pick at most ${MAX_NOTES_DAYS} days`), { code: 'invalid_params' })
    const state = normalizeState(await orca.storage.get(STORE_KEY))
    const board = findBoard(state, boardId)
    const withPr = ctx.lastList.map((w) => ({ ...w, pr: prCache.get(w.id)?.pr ?? null }))
    return { text: buildReleaseNotes(state, board, withPr, first.getTime(), end.getTime()) }
  })

  orca.panels.handle('board.stats', async ({ boardId }) => {
    const state = normalizeState(await orca.storage.get(STORE_KEY))
    const board = findBoard(state, boardId)
    const live = ctx.lastList.map((w) => ({ ...w, usage: ctx.usage?.get(w.id) ?? null }))
    return buildStats(state, board, live)
  })

  // Search everything: every board, including details, notes and card history.
  orca.panels.handle('search.all', async ({ query }) => {
    const state = normalizeState(await orca.storage.get(STORE_KEY))
    const names = new Map(state.boards.map((b) => [b.id, b.name]))
    return searchCards(state, ctx.lastList, query).map((r) => ({ ...r, boardName: names.get(r.boardId) ?? '' }))
  })

  orca.panels.handle('card.activity', async ({ cardId }) => {
    const state = normalizeState(await orca.storage.get(STORE_KEY))
    return { entries: [...(state.activity[cardId] ?? [])].reverse() }
  })

  orca.panels.handle('workspace.open', async ({ workspaceId }) => {
    await orca.host.call('workspace.open', { workspaceId })
    return { ok: true }
  })

  // Recurring tasks: on its day, a repeating template adds its task (named after the template) to
  // its board, once. Called when the worker starts and every hour.
  const runRepeats = () =>
    withState((state) => {
      const now = Date.now()
      const today = localDay(now)
      const due = dueRepeats(state.templates, state.boards, now, today)
      for (const template of due) {
        template.lastRun = today
        if (state.tasks.length >= MAX_TASKS) continue
        const board = state.boards.find((b) => b.id === template.repeatBoardId)
        const task = createTask(state, board, cleanTaskTitle(template.name), template)
        addEntry(state, task.id, `Added by the template "${template.name}", which repeats ${describeRepeat(template.repeat)}`, now, 'created')
      }
      return due.length
    }, false).then((added) => { if (added) orca.panels.post('board.changed', {}) })
      .catch((error) => orca.log(`Recurring tasks failed: ${error.message}`))

  return { runRepeats }
}
