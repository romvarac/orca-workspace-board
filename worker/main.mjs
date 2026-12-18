// The board's worker: reads workspaces from Orca, keeps boards in the plugin's storage, and
// answers the panel. Board rules live in ./board-state.mjs.
import {
  STORE_KEY,
  MAX_BOARDS,
  MAX_TASKS,
  START_AGENTS as START_AGENT_LIST,
  applyAgentStarts,
  applyAutoReview,
  applyMerged,
  belongsTo,
  archiveRemoved,
  cleanTaskTitle,
  makeBoard,
  moveCard,
  newId,
  normalizeState,
  pruneDone,
  pruneGone,
  rememberWorkspaces,
  workspaceNameFor
} from './board-state.mjs'
import { canCheck, knownTool, providerOf, readReview } from './review-status.mjs'
import { defaultPicks, readFeedback } from './feedback.mjs'
import { cleanTaskDetails, fillPrompt, readiness } from './task-details.mjs'
import { diffAlerts, statusBarFor, workspaceToOpen } from './alerts.mjs'
import { activityChanges, addEntry, carryActivity, pruneActivity } from './activity.mjs'
import { RETRY_AFTER_MS, autopilotStatus, countStart } from './autopilot.mjs'
import { buildStandup } from './standup.mjs'
import { MERGE_METHODS, mergeEligibility, mergeRequest, runRequestCommand } from './merge.mjs'
import { reviewerCommand, reviewerPlan } from './review-rules.mjs'
import { cleanBlockedBy, handOverBlocker, openBlockers, wouldCycle } from './dependencies.mjs'
import { cleanLabels } from './filters.mjs'

const REFRESH_DEBOUNCE_MS = 400
const PR_POLL_MS = 3 * 60 * 1000
const PR_CONCURRENCY = 3
const PR_MAX_PER_ROUND = 60
// The status bar keeps this worker running, so a light refresh keeps its counts current.
const STATUS_REFRESH_MS = 60 * 1000

const START_AGENTS = new Set(START_AGENT_LIST)

// The worker's repeating timers, stopped by deactivate when Orca (or a test) stops the worker.
const timers = new Set()
const every = (ms, fn) => timers.add(setInterval(fn, ms))

export function deactivate() {
  for (const id of timers) clearInterval(id)
  timers.clear()
  clearTimeout(refreshTimer)
}

let refreshTimer = null

/** @type {import('orca/worker').Activate} */
export default async function activate(orca) {
  // One write at a time: two panel actions must not overwrite each other's change.
  let queue = Promise.resolve()
  // `notify` tells open panels to redraw; reads that only tidy storage pass false, or a panel's
  // load would trigger another load forever.
  const withState = (fn, notify = true) => {
    const run = queue.then(async () => {
      const state = normalizeState(await orca.storage.get(STORE_KEY))
      const result = await fn(state)
      await orca.storage.set(STORE_KEY, state)
      if (notify) orca.panels.post('board.changed', {})
      return result
    })
    queue = run.catch(() => undefined)
    return run
  }

  async function listWorkspaces() {
    try {
      return await orca.host.call('workspace.list', { includeStatus: true })
    } catch (error) {
      // Hosts before API 1.7 refuse includeStatus; show the board without status then.
      if (error?.code !== 'invalid_params') throw error
      return await orca.host.call('workspace.list', {})
    }
  }

  // Agent runs that started since the last snapshot: workspace id -> when the run started.
  const pendingStarts = new Map()
  // Workspaces Orca reported removed since the last snapshot: workspace id -> when.
  const pendingRemovals = new Map()

  async function snapshot() {
    const { workspaces, truncated } = await listWorkspaces()
    const starts = new Map(pendingStarts)
    pendingStarts.clear()
    const removals = new Map(pendingRemovals)
    pendingRemovals.clear()
    const state = await withState((s) => {
      // Name removed workspaces before forgetting them, then learn the current list.
      archiveRemoved(s, removals)
      rememberWorkspaces(s, workspaces)
      pruneDone(s)
      applyAgentStarts(s, workspaces, starts)
      applyAutoReview(s, workspaces)
      if (!truncated) {
        pruneGone(s, workspaces)
        // Workspaces missing from this list but seen lately (an SSH host offline) keep their history.
        const live = new Set([...workspaces.map((w) => w.id), ...Object.keys(s.lastSeen), ...s.tasks.map((t) => t.id), ...s.done.map((d) => d.workspaceId)])
        pruneActivity(s, live)
      }
      return s
    }, false)
    lastList = workspaces
    void pollPrs()
    // History is fetched per card by the drawer; the whole log could pass the 1 MiB answer cap.
    const { lastSeen, activity, ...forPanel } = state
    const withPr = workspaces.map((w) => ({ ...w, pr: prCache.get(w.id)?.pr ?? null, prChecked: prChecked(w) }))
    void announce(withPr)
    void requestReviewers(withPr)
    void runAutopilot(workspaces, truncated)
    const autopilot = Object.fromEntries(state.boards.map((b) => {
      const { state: mode, reason, today, cap } = autopilotStatus(state, b, workspaces, Date.now(), truncated)
      return [b.id, { mode, reason, today, cap }]
    }))
    return { ...forPanel, workspaces: withPr, truncated, tools, autopilot }
  }

  // Asks each board's reviewers to review new requests, once per request. Marked as asked before
  // the command runs, so a failure is reported in the card's history rather than retried forever.
  let asking = false
  async function requestReviewers(withPr) {
    // One pass at a time: two passes would both plan the same request before either marks it.
    if (asking) return
    asking = true
    try {
      const state = normalizeState(await orca.storage.get(STORE_KEY))
      const plan = reviewerPlan(state, withPr.filter(canCheck))
      for (const ask of plan) {
        const ws = withPr.find((w) => w.id === ask.workspaceId)
        const name = `${ask.kind === 'MR' ? 'MR !' : 'PR #'}${ask.number}`
        await withState((s) => {
          for (const id of ask.boardIds) {
            const b = s.boards.find((x) => x.id === id)
            if (b) b.reviewersAsked[ask.workspaceId] = ask.number
          }
        }, false)
        let line
        try {
          const provider = await providerOf(ws)
          await runRequestCommand(reviewerCommand(provider, ask.number, ask.reviewers), ws, 'request reviewers')
          line = `Asked ${ask.reviewers.join(', ')} to review ${name}`
        } catch (error) {
          line = `Could not ask reviewers for ${name}: ${error?.message ?? error}`
        }
        await withState((s) => addEntry(s, ask.workspaceId, line, Date.now(), 'reviewers'))
      }
    } catch (error) {
      orca.log(`requesting reviewers failed: ${error?.message ?? error}`)
    } finally {
      asking = false
    }
  }

  // Whether "no request" is a real answer for a workspace: its tool ran and answered for it.
  function prChecked(ws) {
    const tool = knownTool(ws)
    return prCache.has(ws.id) && !!tool && tools[tool] === 'ok'
  }

  // Desktop notifications for changes worth interrupting for, and the status bar counts.
  let alertMemory = {}
  let lastWithPr = []
  // One announce at a time: two at once would both see a change as new and say it twice.
  let announceQueue = Promise.resolve()
  function announce(withPr) {
    announceQueue = announceQueue.then(() => announceNow(withPr))
    return announceQueue
  }
  async function announceNow(withPr) {
    lastWithPr = withPr
    try {
      const prefs = {
        needsYou: (await orca.settings.get('notifyNeedsYou')) !== false,
        ci: (await orca.settings.get('notifyCi')) !== false,
        review: (await orca.settings.get('notifyReview')) !== false
      }
      const changes = activityChanges(alertMemory, withPr)
      const { alerts, next } = diffAlerts(alertMemory, withPr, prefs)
      alertMemory = next
      if (changes.length) {
        await withState((s) => { for (const c of changes) addEntry(s, c.id, c.text, Date.now(), c.kind) })
      }
      for (const alert of alerts) await orca.host.call('notifications.show', alert)
      if (orca.host.has('statusBar.update')) {
        await orca.host.call('statusBar.update', { id: 'board-status', ...statusBarFor(withPr) })
      }
    } catch (error) {
      orca.log(`announce failed: ${error?.code ?? ''} ${error?.message ?? error}`)
    }
  }

  orca.commands.register('open-needs-you', async () => {
    const target = workspaceToOpen(lastWithPr)
    if (target) {
      await orca.host.call('workspace.open', { workspaceId: target.id })
      return
    }
    await orca.host.call('notifications.show', { title: 'Nothing needs you', body: 'No agent is waiting and no CI is failing.' })
  })
  every(STATUS_REFRESH_MS, () => { void snapshot().catch((e) => orca.log(`status refresh failed: ${e.message}`)) })

  // Pull request status, read with gh in the background so the board never waits on GitHub.
  const prCache = new Map() // workspace id -> { pr, at }
  const forcedPr = new Set()
  // Each tool's state as the board shows it: unknown, ok, missing or auth (signed out).
  const tools = { gh: 'unknown', glab: 'unknown' }
  let lastList = []
  let polling = false

  async function pollPrs() {
    if (polling) return
    polling = true
    try {
      const now = Date.now()
      const due = lastList
        .filter(canCheck)
        .filter((w) => forcedPr.has(w.id) || now - (prCache.get(w.id)?.at ?? 0) > PR_POLL_MS)
        .slice(0, PR_MAX_PER_ROUND)
      if (!due.length) return
      let changed = false
      // A tool found missing is skipped for the rest of this round only, so installing it later
      // takes effect on the next round without restarting the plugin.
      const missingNow = new Set()
      const queue = [...due]
      const workers = Array.from({ length: PR_CONCURRENCY }, async () => {
        while (queue.length) {
          const ws = queue.shift()
          forcedPr.delete(ws.id)
          if (missingNow.has(knownTool(ws))) continue
          try {
            const pr = await readReview(ws)
            const before = JSON.stringify(prCache.get(ws.id)?.pr ?? null)
            prCache.set(ws.id, { pr, at: Date.now() })
            if (JSON.stringify(pr) !== before) changed = true
            const tool = knownTool(ws)
            if (tool) tools[tool] = 'ok'
          } catch (error) {
            prCache.set(ws.id, { pr: prCache.get(ws.id)?.pr ?? null, at: Date.now() })
            if (error.tool) {
              tools[error.tool] = error.code.endsWith('_missing') ? 'missing' : 'auth'
              if (tools[error.tool] === 'missing') missingNow.add(error.tool)
            }
            else orca.log(`review status failed in ${ws.name}: ${error.message}`)
          }
        }
      })
      await Promise.all(workers)
      const live = new Set(lastList.map((w) => w.id))
      for (const id of prCache.keys()) if (!live.has(id)) prCache.delete(id)
      if (changed) {
        const prs = new Map([...prCache].map(([id, entry]) => [id, entry.pr]))
        await withState((s) => applyMerged(s, lastList, prs))
        const withPr = lastList.map((w) => ({ ...w, pr: prCache.get(w.id)?.pr ?? null }))
        void announce(withPr)
        void requestReviewers(withPr)
      }
    } finally {
      polling = false
    }
  }
  every(PR_POLL_MS, () => { void pollPrs().catch((e) => orca.log(`PR poll failed: ${e.message}`)) })

  const findBoard = (state, boardId) => {
    const board = state.boards.find((b) => b.id === boardId)
    if (!board) throw Object.assign(new Error('That board no longer exists'), { code: 'conflict' })
    return board
  }
  const hasColumn = (board, col) => board.columns.some((c) => c.id === col)

  orca.panels.handle('board.snapshot', () => snapshot())

  orca.panels.handle('board.move', ({ boardId, cardId, kind, col }) =>
    withState((state) => {
      const board = findBoard(state, boardId)
      if (!hasColumn(board, col)) throw Object.assign(new Error('Unknown column'), { code: 'invalid_params' })
      if (kind === 'task') {
        const task = state.tasks.find((t) => t.id === cardId && t.boardId === boardId)
        if (task && task.col !== col) {
          task.col = col
          task.movedAt = Date.now()
          addEntry(state, task.id, `Moved to ${board.columns.find((c) => c.id === col)?.name ?? col}`, Date.now(), 'moved', col)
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
  orca.panels.handle('task.add', ({ boardId, title, priority, labels, blockedBy }) =>
    withState((state) => {
      const board = findBoard(state, boardId)
      const clean = cleanTaskTitle(title)
      if (!clean) throw Object.assign(new Error('A task needs a title'), { code: 'invalid_params' })
      if (state.tasks.length >= MAX_TASKS) throw Object.assign(new Error(`At most ${MAX_TASKS} tasks`), { code: 'invalid_params' })
      const id = newId('task')
      const task = {
        id,
        boardId,
        title: clean,
        col: board.columns[0].id,
        createdAt: Date.now(),
        movedAt: Date.now(),
        ...cleanTaskDetails({ priority }),
        labels: cleanLabels(labels),
        // A new task cannot be part of a circle: nothing waits on it yet.
        blockedBy: cleanBlockedBy(blockedBy, id)
      }
      state.tasks.push(task)
      addEntry(state, task.id, 'Task created', Date.now(), 'created')
      return { ok: true, taskId: id }
    })
  )

  orca.panels.handle('done.delete', ({ doneId }) =>
    withState((state) => {
      state.done = state.done.filter((d) => d.id !== doneId)
      return { ok: true }
    })
  )

  orca.panels.handle('task.update', ({ taskId, title, blockedBy, labels, ...details }) =>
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
      const cleanTitle = cleanTaskTitle(title)
      if (cleanTitle) task.title = cleanTitle
      Object.assign(task, cleanTaskDetails(details))
      addEntry(state, task.id, 'Details edited', Date.now(), 'edited')
      return { ok: true }
    })
  )

  orca.panels.handle('task.delete', ({ taskId }) =>
    withState((state) => {
      state.tasks = state.tasks.filter((t) => t.id !== taskId)
      return { ok: true }
    })
  )

  orca.panels.handle('projects.list', async () => {
    const { projects } = await orca.host.call('project.list', {})
    return { projects: projects.filter((p) => p.kind === 'git' && !p.hidden).map((p) => ({ id: p.id, name: p.name, hostId: p.hostId })) }
  })

  // Turns a task card into a workspace with an agent working on it. Orca creates the branch and
  // worktree, then starts the agent with the prompt once the project's setup has run.
  /**
   * Turns a task card into a workspace with an agent working on it, for Start and for Autopilot.
   * Orca creates the branch and worktree, then starts the agent with the prompt once the
   * project's setup has run. `by` names who started it, for the card's history.
   */
  // Tasks being started right now: a second Start (a click racing Autopilot) is refused.
  const startingTasks = new Set()

  async function startTask({ taskId, boardId, projectId, agent, name, prompt, open, by = '' }) {
    if (!START_AGENTS.has(agent)) throw Object.assign(new Error('Unknown agent'), { code: 'invalid_params' })
    if (typeof projectId !== 'string' || !projectId) throw Object.assign(new Error('Pick a project'), { code: 'invalid_params' })
    // Reserve the task inside the write queue, so no other start or edit can slip in between.
    await withState((state) => {
      const task = state.tasks.find((t) => t.id === taskId && t.boardId === boardId)
      if (!task) throw Object.assign(new Error('That task no longer exists; it may have been started already'), { code: 'conflict' })
      if (startingTasks.has(taskId)) throw Object.assign(new Error('That task is already starting'), { code: 'conflict' })
      const waiting = openBlockers(state, task, lastList)
      if (waiting.length) {
        throw Object.assign(new Error(`Blocked by ${waiting.map((w) => w.name).join(', ')}: finish ${waiting.length === 1 ? 'it' : 'them'} first`), { code: 'conflict' })
      }
      const board = state.boards.find((b) => b.id === boardId)
      if (board?.requireReady) {
        const { ready, missing } = readiness(task)
        if (!ready) throw Object.assign(new Error(`Not ready: add ${missing.join(' and ')}`), { code: 'invalid_params' })
      }
      startingTasks.add(taskId)
    }, false)
    try {
      const cleanName = cleanTaskTitle(name)
      const cleanPrompt = typeof prompt === 'string' ? prompt.trim().slice(0, 8000) : ''
      const created = await orca.host.call('workspace.create', {
        projectId,
        agent,
        ...(cleanName ? { name: cleanName } : {}),
        ...(cleanPrompt ? { prompt: cleanPrompt } : {}),
        open: open === true
      })
      // The workspace exists now. From here nothing may leave the task card behind, or a retry
      // would create a second workspace: later problems are logged, never thrown.
      let workspaceId = created.workspaceId
      let label = cleanName
      try {
        const { workspaces } = await listWorkspaces()
        // workspace.create answers the id other methods take. Match the list row by that id only;
        // a name can belong to an older workspace, so guessing by name could pick the wrong one.
        const row = workspaces.find((w) => w.id === created.workspaceId || w.id.endsWith(`:${created.workspaceId}`))
        if (row) {
          workspaceId = row.id
          label = row.name
        }
      } catch (error) {
        orca.log(`started ${workspaceId} but could not list workspaces: ${error?.message ?? error}`)
      }
      try {
        await withState((state) => {
          state.tasks = state.tasks.filter((t) => t.id !== taskId)
          handOverBlocker(state, taskId, workspaceId)
          carryActivity(state, taskId, workspaceId)
          addEntry(state, workspaceId, `Started${by ? ` by ${by}` : ''} as workspace ${label} with ${agent}`, Date.now(), 'started')
          const board = state.boards.find((b) => b.id === boardId)
          if (!board) return
          if (!board.pinned.includes(workspaceId)) board.pinned.push(workspaceId)
          if (hasColumn(board, 'in-progress')) moveCard(state, board, workspaceId, 'in-progress', by ? `${by} started it` : 'task started')
        })
      } catch (error) {
        orca.log(`started ${workspaceId} but could not update the board: ${error?.message ?? error}`)
      }
      return { workspaceId }
    } finally {
      startingTasks.delete(taskId)
    }
  }

  orca.panels.handle('task.start', (input) => startTask({ ...input, by: '' }))

  // Autopilot: after each refresh, start at most one ready task on one board, never two at once.
  let piloting = false
  async function runAutopilot(workspaces, truncated) {
    // A cut-short list under-counts In progress, so starting now could pass the limit.
    if (piloting || truncated) return
    piloting = true
    try {
      const state = normalizeState(await orca.storage.get(STORE_KEY))
      for (const board of state.boards) {
        const plan = autopilotStatus(state, board, workspaces)
        if (plan.state !== 'start') continue
        const task = state.tasks.find((t) => t.id === plan.taskId)
        let started = false
        try {
          await startTask({
            taskId: task.id,
            boardId: board.id,
            projectId: board.defaultProjectId,
            agent: board.defaultAgent,
            name: workspaceNameFor(task.title),
            prompt: fillPrompt(board.promptTemplate, task),
            open: board.defaultOpen,
            by: 'Autopilot'
          })
          started = true
        } catch (error) {
          // Pause the whole board, not just this task: a bad default project or agent would fail
          // every task. Written without a redraw notice, so the failure cannot trigger another run.
          await withState((s) => {
            const t = s.tasks.find((x) => x.id === task.id)
            if (t) t.autopilotSkipUntil = Date.now() + RETRY_AFTER_MS
            const b = s.boards.find((x) => x.id === board.id)
            if (b) b.autopilotPauseUntil = Date.now() + RETRY_AFTER_MS
            addEntry(s, task.id, `Autopilot could not start it: ${error?.message ?? error}. Autopilot on this board pauses for an hour.`, Date.now(), 'autopilot-failed')
          }, false)
        }
        if (started) {
          try {
            await withState((s) => { const b = s.boards.find((x) => x.id === board.id); if (b) countStart(b) })
            if ((await orca.settings.get('notifyAutopilot')) !== false) {
              await orca.host.call('notifications.show', { title: 'Autopilot started a task', body: task.title })
            }
          } catch (error) {
            orca.log(`autopilot started ${task.title} but could not record or announce it: ${error?.message ?? error}`)
          }
        }
        return
      }
    } catch (error) {
      orca.log(`autopilot failed: ${error?.message ?? error}`)
    } finally {
      piloting = false
    }
  }

  // Fix it, step 1: the request's review comments and failing checks. The panel lists them, the
  // person picks comments (writers' ones are picked by default), reads and edits the prompt, and
  // presses Start; nothing runs before that.
  const findLocal = (workspaceId) => {
    const ws = lastList.find((w) => w.id === workspaceId)
    if (!ws || !canCheck(ws)) throw Object.assign(new Error('Fix it works for workspaces on this machine only'), { code: 'invalid_params' })
    return ws
  }
  orca.panels.handle('fix.prepare', async ({ workspaceId }) => {
    const ws = findLocal(workspaceId)
    const provider = await providerOf(ws)
    if (!provider) throw Object.assign(new Error('No signed-in GitHub or GitLab for this repo'), { code: 'invalid_params' })
    const feedback = await readFeedback(ws, provider)
    if (!feedback?.number) throw Object.assign(new Error('No open pull or merge request for this branch'), { code: 'invalid_params' })
    // The panel shows each comment with its author and builds the prompt from the ones picked.
    return { feedback, picks: defaultPicks(feedback) }
  })

  // Fix it, step 2: start the agent in the same workspace and put the card back in In progress.
  orca.panels.handle('fix.start', async ({ workspaceId, agent, prompt }) => {
    if (!START_AGENTS.has(agent)) throw Object.assign(new Error('Unknown agent'), { code: 'invalid_params' })
    const ws = findLocal(workspaceId)
    const text = typeof prompt === 'string' ? prompt.trim().slice(0, 8000) : ''
    if (!text) throw Object.assign(new Error('The prompt is empty'), { code: 'invalid_params' })
    await orca.host.call('agent.launch', { workspaceId: ws.id, agent, prompt: text })
    await withState((state) => {
      addEntry(state, ws.id, `Fix it: ${agent} restarted with the review feedback`, Date.now(), 'fix')
      for (const board of state.boards) {
        if (belongsTo(board, ws) && board.columns.some((c) => c.id === 'in-progress')) moveCard(state, board, ws.id, 'in-progress', 'Fix it')
      }
    })
    return { ok: true }
  })

  // Card drawer: a workspace's agents, its terminals' latest output, and its history.
  const OUTPUT_LINES = 80
  const RESUMABLE = new Set(['claude', 'codebuddy', 'codex', 'qoder', 'qoder-cn', 'qwen-code', 'gemini', 'antigravity', 'opencode', 'opencode2', 'pi', 'mimo-code', 'droid', 'grok', 'devin', 'omp', 'prime-agent', 'copilot', 'cursor', 'kimi', 'muse', 'zcode', 'dsh', 'jcode', 'kiro', 'hermes'])
  // Agents that wait for a person first, then working ones: the terminal the drawer shows first.
  const AGENT_ORDER = { blocked: 0, waiting: 1, working: 2, done: 3 }

  const terminalsOf = async (workspaceId) => (await orca.host.call('terminal.list', { workspaceId })).terminals
  async function agentsOf(workspaceId) {
    // `workspaceId` on agents.list arrived in host API 1.10; older Orca shows no agent list.
    if (!orca.host.has('agents.list') || (orca.api?.minor ?? 0) < 10) return []
    try {
      return (await orca.host.call('agents.list', { workspaceId })).agents
    } catch {
      return []
    }
  }
  async function terminalOf(workspaceId, terminalId) {
    const terminals = await terminalsOf(workspaceId)
    if (!terminals.some((t) => t.id === terminalId)) {
      throw Object.assign(new Error('That terminal is not in this workspace'), { code: 'invalid_params' })
    }
    return terminalId
  }
  const readOutput = async (terminalId) => (await orca.host.call('terminal.read', { terminalId, maxLines: OUTPUT_LINES })).lines

  orca.panels.handle('card.details', async ({ workspaceId }) => {
    const [terminals, agents] = await Promise.all([terminalsOf(workspaceId), agentsOf(workspaceId)])
    const ordered = [...agents].filter((a) => a.terminalId).sort((x, y) => (AGENT_ORDER[x.state] ?? 9) - (AGENT_ORDER[y.state] ?? 9))
    const terminalId = ordered[0]?.terminalId ?? terminals[0]?.id ?? null
    const output = terminalId ? await readOutput(terminalId).catch(() => []) : []
    const state = normalizeState(await orca.storage.get(STORE_KEY))
    return {
      terminals,
      agents: agents.map((a) => ({ terminalId: a.terminalId, title: a.title, agent: a.agent, state: a.state, since: a.stateStartedAt, resumable: !!a.sessionId && RESUMABLE.has(a.agent) && a.state === 'done', sessionId: a.sessionId ?? null })),
      terminalId,
      output,
      entries: [...(state.activity[workspaceId] ?? [])].reverse()
    }
  })

  orca.panels.handle('card.output', async ({ workspaceId, terminalId }) => ({ output: await readOutput(await terminalOf(workspaceId, terminalId)) }))

  orca.panels.handle('card.resume', async ({ workspaceId, sessionId }) => {
    const agent = (await agentsOf(workspaceId)).find((a) => a.sessionId === sessionId)
    if (!agent || !RESUMABLE.has(agent.agent)) throw Object.assign(new Error('That agent session cannot be resumed here'), { code: 'invalid_params' })
    const result = await orca.host.call('agent.resume', { workspaceId, agent: agent.agent, sessionId })
    await withState((state) => addEntry(state, workspaceId, `Resumed ${agent.agent}${agent.title ? `: ${agent.title}` : ''}`, Date.now(), 'resume'))
    return result
  })

  // Reply from the board: types what the person wrote into one of this workspace's terminals, as
  // if they typed it there. Only from a Send click in the panel; never on its own.
  const REPLY_MAX = 2000
  orca.panels.handle('card.reply', async ({ workspaceId, terminalId, text, enter }) => {
    const id = await terminalOf(workspaceId, terminalId)
    // One line: control characters (Escape sequences, a stray Enter) are dropped, not sent.
    const line = String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, REPLY_MAX)
    const pressEnter = enter !== false
    if (!line && !pressEnter) throw Object.assign(new Error('Nothing to send'), { code: 'invalid_params' })
    const { accepted } = await orca.host.call('terminal.sendText', { terminalId: id, text: line, enter: pressEnter })
    if (!accepted) throw Object.assign(new Error('The terminal did not take the text'), { code: 'action_failed' })
    const shown = line ? `"${line.length > 60 ? `${line.slice(0, 60)}…` : line}"` : 'Enter'
    await withState((state) => addEntry(state, workspaceId, `You replied: ${shown}`, Date.now(), 'reply'))
    return { ok: true }
  })

  const STANDUP_HOURS = new Set([24, 72, 168])
  orca.panels.handle('board.standup', async ({ boardId, hours }) => {
    const state = normalizeState(await orca.storage.get(STORE_KEY))
    const board = findBoard(state, boardId)
    const period = STANDUP_HOURS.has(hours) ? hours : 24
    const withPr = lastList.map((w) => ({ ...w, pr: prCache.get(w.id)?.pr ?? null }))
    return { text: buildStandup(state, board, withPr, period) }
  })

  orca.panels.handle('card.activity', async ({ cardId }) => {
    const state = normalizeState(await orca.storage.get(STORE_KEY))
    return { entries: [...(state.activity[cardId] ?? [])].reverse() }
  })

  // Merge from the board: only after the person confirms in the panel. The request is read again
  // first, so a stale card (approval withdrawn, CI turned red) cannot merge.
  orca.panels.handle('review.merge', async ({ workspaceId, method }) => {
    if (!MERGE_METHODS.includes(method)) throw Object.assign(new Error('Unknown merge method'), { code: 'invalid_params' })
    const ws = findLocal(workspaceId)
    const provider = await providerOf(ws)
    if (!provider) throw Object.assign(new Error('No signed-in GitHub or GitLab for this repo'), { code: 'invalid_params' })
    const pr = await readReview(ws)
    const { ok, reason } = mergeEligibility(pr)
    if (!ok) throw Object.assign(new Error(`Not merged: ${reason}`), { code: 'conflict' })
    await mergeRequest(ws, provider, pr.number, method)
    const name = `${pr.kind === 'MR' ? 'MR !' : 'PR #'}${pr.number}`
    await withState((state) => addEntry(state, ws.id, `You merged ${name} (${method})`, Date.now(), 'merge-click'))
    // Read the new state now, so the card moves to Done without waiting for the next poll.
    prCache.delete(ws.id)
    forcedPr.add(ws.id)
    void pollPrs()
    return { ok: true, name }
  })

  orca.panels.handle('workspace.open', async ({ workspaceId }) => {
    await orca.host.call('workspace.open', { workspaceId })
    return { ok: true }
  })

  // Agent and workspace changes: apply auto-review now (even with the panel closed), then tell
  // any open panel to redraw. Debounced because one agent turn sends several events.
  const refresh = () => {
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      snapshot()
        .then(() => orca.panels.post('board.changed', {}))
        .catch((error) => orca.log(`refresh failed: ${error?.code ?? ''} ${error?.message ?? error}`))
    }, REFRESH_DEBOUNCE_MS)
  }
  orca.events.on('agent.status.changed', (event) => {
    const id = event.workspaceListId ?? event.workspaceId
    const state = event.mainAgent?.state ?? event.state
    if (id && state === 'working') pendingStarts.set(id, event.mainAgent?.stateStartedAt ?? event.receivedAt)
    // A finished agent may have just opened or updated a pull request: check it now.
    if (id && state === 'done') forcedPr.add(id)
    refresh()
  })
  orca.events.on('workspace.removed', (event) => {
    const id = event.workspaceListId ?? event.workspaceId
    if (id) pendingRemovals.set(id, Date.now())
    refresh()
  })
  orca.events.on('workspace.created', refresh)
}
