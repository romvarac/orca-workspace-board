// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// Features: one task per repo grouped under a name and a shared contract.
import { MAX_TASKS, cleanTaskTitle, doneColumn, newId, workspaceNameFor } from '../board-state.mjs'
import { addEntry } from '../activity.mjs'
import { CONTRACT_MAX, FEATURES_MAX, FEATURE_MEMBERS_MAX, FEATURE_MEMBERS_MIN, NAME_MAX, featurePrompt, mergeOrder, planFeatureTasks, planMerge } from '../features.mjs'
import { openBlockers } from '../dependencies.mjs'
import { fillPrompt } from '../task-details.mjs'
import { createTask } from './tasks.mjs'
import { MERGE_METHODS, mergeRequest } from '../merge.mjs'
import { canCheck, providerOf, readReview } from '../review-status.mjs'
import { startWatch } from '../merge-watch.mjs'

// Same cap as cleanFeatures, so a stored name is never cut on the next load.
const cleanName = (name) => cleanTaskTitle(name).slice(0, NAME_MAX).trim()
const invalid = (message) => Object.assign(new Error(message), { code: 'invalid_params' })
const cleanContract = (contract) => (typeof contract === 'string' ? contract.slice(0, CONTRACT_MAX) : '')

export function installFeatures(ctx) {
  const { orca, withState, findBoard, START_AGENTS, listWorkspaces, prCache, forcedPr } = ctx
  const merging = new Set()

  orca.panels.handle('feature.create', async ({ boardId, name, contract, projectIds }) => {
    const clean = cleanName(name)
    if (!clean) throw invalid('A feature needs a name')
    const ids = [...new Set(Array.isArray(projectIds) ? projectIds.filter((id) => typeof id === 'string') : [])]
    if (ids.length < FEATURE_MEMBERS_MIN || ids.length > FEATURE_MEMBERS_MAX) throw invalid(`A feature needs ${FEATURE_MEMBERS_MIN} to ${FEATURE_MEMBERS_MAX} projects`)
    // Read before the write queue: the project list is an async host call.
    const { projects } = await orca.host.call('project.list', {})
    const known = projects.filter((p) => p.kind === 'git' && !p.hidden)
    const chosen = ids.map((id) => known.find((p) => p.id === id))
    if (chosen.includes(undefined)) throw invalid('Unknown project')
    return withState((state) => {
      const board = findBoard(state, boardId)
      if (state.features.length >= FEATURES_MAX) throw invalid(`At most ${FEATURES_MAX} features`)
      if (state.tasks.length + chosen.length > MAX_TASKS) throw invalid(`At most ${MAX_TASKS} tasks`)
      const template = board.defaultTemplateId ? state.templates.find((t) => t.id === board.defaultTemplateId) ?? null : null
      const members = planFeatureTasks(clean, chosen).map(({ title, projectId }) => {
        const task = createTask(state, board, cleanTaskTitle(title), template)
        task.projectId = projectId
        addEntry(state, task.id, template ? `Task created from template "${template.name}"` : 'Task created', Date.now(), 'created')
        return task.id
      })
      const feature = { id: newId('feature'), boardId: board.id, name: clean, contract: cleanContract(contract), members, after: {}, createdAt: Date.now() }
      state.features.push(feature)
      return { featureId: feature.id }
    })
  })

  const findFeature = (state, featureId) => {
    const feature = state.features.find((f) => f.id === featureId)
    if (!feature) throw Object.assign(new Error('That feature no longer exists'), { code: 'conflict' })
    return feature
  }

  orca.panels.handle('feature.update', ({ featureId, name, contract }) =>
    withState((state) => {
      const feature = findFeature(state, featureId)
      const clean = cleanName(name)
      if (!clean) throw invalid('A feature needs a name')
      feature.name = clean
      feature.contract = cleanContract(contract)
      return { ok: true }
    })
  )

  // Removes only the grouping; the cards stay on the board.
  orca.panels.handle('feature.delete', ({ featureId }) =>
    withState((state) => {
      state.features = state.features.filter((f) => f.id !== featureId)
      return { ok: true }
    })
  )

  // Starts every member that is still a task, dependencies first. A member that cannot start is
  // reported and the rest go on; `ctx.startTask` is the same start the card's Start button uses.
  orca.panels.handle('feature.start', async ({ featureId, agent }) => {
    if (!START_AGENTS.has(agent)) throw invalid('Unknown agent')
    const { projects } = await orca.host.call('project.list', {})
    const projectNames = new Map(projects.map((p) => [p.id, p.name]))
    const { feature, order, tasks, board, workspaces } = await withState((state) => {
      const found = findFeature(state, featureId)
      const merge = mergeOrder(state, found)
      if (merge.cycle) throw invalid('These repos wait on each other in a circle')
      return { feature: structuredClone(found), order: merge.order, tasks: structuredClone(state.tasks), board: structuredClone(findBoard(state, found.boardId)), workspaces: ctx.lastList }
    }, false)
    const taskOf = (id) => tasks.find((t) => t.id === id)
    // What each member is called to its siblings: the project, and the branch once it is known.
    const infoOf = new Map(order.map((id) => {
      const task = taskOf(id)
      const row = workspaces.find((w) => w.id === id)
      return [id, { project: task ? projectNames.get(task.projectId) ?? task.title : row?.project ?? id, branch: row?.branch ?? null }]
    }))
    // The branch is only a hint for siblings: a list that fails must not undo a start.
    const branchOf = async (workspaceId) => {
      try {
        const { workspaces: fresh } = await listWorkspaces()
        return fresh.find((w) => w.id === workspaceId)?.branch ?? null
      } catch (error) {
        orca.log(`could not read the branch of ${workspaceId}: ${error?.message ?? error}`)
        return null
      }
    }
    const started = []
    const skipped = []
    // Workspaces this call started: workspace id -> task title. A sibling started earlier in the
    // loop is a workspace now, and the next member's blockedBy was handed over to it.
    const startedHere = new Map()
    for (const id of order) {
      const planned = taskOf(id)
      if (!planned) continue
      if (!planned.projectId) {
        skipped.push({ name: planned.title, reason: 'No project set' })
        continue
      }
      try {
        // Read fresh: starting a sibling changed this task's blockedBy after the snapshot above.
        const waiting = await withState((state) => {
          const task = state.tasks.find((t) => t.id === id)
          if (!task) return null
          return [...openBlockers(state, task, ctx.lastList).map((w) => w.name), ...task.blockedBy.filter((b) => startedHere.has(b)).map((b) => startedHere.get(b))]
        }, false)
        if (waiting === null) continue
        if (waiting.length) {
          skipped.push({ name: planned.title, reason: `Blocked by ${waiting.join(', ')}` })
          continue
        }
        const siblings = order.filter((other) => other !== id).map((other) => infoOf.get(other))
        const { workspaceId } = await ctx.startTask({ taskId: id, boardId: feature.boardId, projectId: planned.projectId, agent, name: workspaceNameFor(planned.title), prompt: featurePrompt(fillPrompt(board.promptTemplate, planned, { handoff: false }), feature, siblings), open: false, by: 'Start all' })
        started.push(planned.title)
        startedHere.set(workspaceId, planned.title)
        infoOf.get(id).branch = await branchOf(workspaceId)
      } catch (error) {
        skipped.push({ name: planned.title, reason: error?.message ?? String(error) })
      }
    }
    return { started, skipped }
  })

  // Merge all, after the person confirmed in the panel: each repo's request into its default
  // branch, dependencies first. Every request is read again right before its turn, and the run
  // stops at the first one that cannot merge, so nothing after a stop is merged.
  orca.panels.handle('feature.mergeAll', async ({ featureId, method }) => {
    if (!MERGE_METHODS.includes(method)) throw invalid('Unknown merge method')
    if (merging.has(featureId)) throw Object.assign(new Error('Merge all is already running for this feature'), { code: 'conflict' })
    merging.add(featureId)
    try {
      const { feature, order, tasks, done } = await withState((state) => {
        const found = findFeature(state, featureId)
        const merge = mergeOrder(state, found)
        if (merge.cycle) throw invalid('These repos wait on each other in a circle')
        const board = state.boards.find((b) => b.id === found.boardId)
        return { feature: structuredClone(found), order: merge.order, tasks: structuredClone(state.tasks), done: board ? doneColumn(board) : null }
      }, false)
      const merged = []
      let stopped = null
      for (const id of order) {
        const task = tasks.find((t) => t.id === id)
        const ws = ctx.lastList.find((w) => w.id === id)
        const label = task?.title ?? ws?.project ?? ws?.name ?? id
        const stop = (reason) => ({ name: label, reason })
        if (!ws) {
          // A task already in Done counts as prod in the roll-up, so it does not stop the run.
          if (task && done && task.col === done) continue
          stopped = stop(task ? 'Not started yet' : 'This card no longer exists')
          break
        }
        if (!canCheck(ws)) {
          stopped = stop('Not on this machine')
          break
        }
        try {
          const provider = await providerOf(ws)
          if (!provider) {
            stopped = stop('No signed-in GitHub or GitLab for this repo')
            break
          }
          const pr = await readReview(ws)
          const plan = planMerge([id], new Map([[id, pr]]))
          if (plan.refused) {
            stopped = stop(plan.refused.reason)
            break
          }
          if (plan.next === null) continue // already merged
          await mergeRequest(ws, provider, pr.number, method)
          const name = `${pr.kind === 'MR' ? 'MR !' : 'PR #'}${pr.number}`
          prCache.delete(ws.id)
          forcedPr.add(ws.id)
          merged.push(`${name} · ${label}`)
          // The merge happened: a history write that fails must not report it as a stop.
          try {
            await withState((state) => {
              addEntry(state, ws.id, `You merged ${name} (${method}) as part of ${feature.name}`, Date.now(), 'merge-click')
              startWatch(state, ws.id, pr, method, Date.now())
            })
          } catch (error) {
            orca.log(`merged ${name} but could not add it to the card's history: ${error?.message ?? error}`)
          }
        } catch (error) {
          stopped = stop(error?.message ?? String(error))
          break
        }
      }
      void ctx.pollPrs?.()
      return { merged, stopped }
    } finally {
      merging.delete(featureId)
    }
  })
}
