// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// Start and Autopilot: turning a task into a workspace with an agent, one at a time.
import { cleanTaskTitle, moveCard, normalizeState, STORE_KEY, workspaceNameFor } from '../board-state.mjs'
import { fillPrompt, readiness } from '../task-details.mjs'
import { addEntry, carryActivity } from '../activity.mjs'
import { RETRY_AFTER_MS, autopilotStatus, countStart } from '../autopilot.mjs'
import { handOverBlocker, openBlockers } from '../dependencies.mjs'
import { handOverFeature } from '../features.mjs'

export function installStart(ctx) {
  const { orca, withState, listWorkspaces, hasColumn, START_AGENTS } = ctx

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
      const waiting = openBlockers(state, task, ctx.lastList)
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
          const started = state.tasks.find((t) => t.id === taskId)
          if (started?.due || started?.notes?.length) state.cardMeta[workspaceId] = { due: started.due, notes: started.notes }
          state.tasks = state.tasks.filter((t) => t.id !== taskId)
          handOverBlocker(state, taskId, workspaceId)
          handOverFeature(state, taskId, workspaceId, started?.blockedBy)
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

  return { startTask, runAutopilot }
}
