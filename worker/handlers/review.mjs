// Part of the board's worker; see ../main.mjs for how the parts are wired together.
// Pull and merge requests: polling their status, asking reviewers, Fix it, and Merge.
import { applyMerged, applyOnDev, belongsTo, normalizeState, STORE_KEY, wantsDev } from '../board-state.mjs'
import { canCheck, knownTool, providerOf, readReview } from '../review-status.mjs'
import { defaultPicks, readFeedback } from '../feedback.mjs'
import { addEntry } from '../activity.mjs'
import { relaunch } from './agent-host.mjs'
import { MERGE_METHODS, mergeEligibility, mergeRequest, runRequestCommand } from '../merge.mjs'
import { readDev } from '../env-status.mjs'
import { deployDue, deployEligible, isSafeEnvironment, knownMergeSha, nextDeployEntry, readDeploy } from '../deploy-status.mjs'
import { CONFLICT_LABELS, REBASE_PROMPT } from '../loop.mjs'
import { reviewerCommand, reviewerPlan } from '../review-rules.mjs'
import { nextWatch, readMainChecks, revertPrompt, startWatch, watchDue, watchLine } from '../merge-watch.mjs'
import { createTask } from './tasks.mjs'

const PR_POLL_MS = 3 * 60 * 1000
const PR_CONCURRENCY = 3
const PR_MAX_PER_ROUND = 60
const DEV_PROVIDERS = { gh: 'github', glab: 'gitlab' }

/**
 * The PR cache entry after a read: `read` is `{ pr, startedAt }` on success, null on failure. `at`
 * (every read) schedules the next poll; `okAt` (successful reads only) says how fresh `pr` is, and
 * a failure keeps the previous `pr` and `okAt`. `okAt` is when the read started: a PR opened
 * while it ran is not in its answer.
 */
export function nextPrEntry(prev, read, now) {
  if (read) return { pr: read.pr, at: now, okAt: read.startedAt }
  return { pr: prev?.pr ?? null, at: now, okAt: prev?.okAt ?? null }
}

export function installReview(ctx) {
  const { orca, withState, prCache, devCache, deployCache, forcedPr, tools, START_AGENTS } = ctx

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

  // Reads whether the workspace's branch is in the dev branch, for cards that need it. A failure
  // is logged and the previous answer kept, so it never breaks request polling. Returns whether
  // the stored dev status changed. An empty setting (dev tracking off) clears the entry.
  async function refreshDev(ws, tool, setting, state) {
    if (!wantsDev(state, ws) || !setting) return devCache.delete(ws.id)
    const provider = DEV_PROVIDERS[tool]
    if (!provider) return false
    try {
      const dev = await readDev(ws, provider, setting, devCache.get(ws.id)?.dev ?? null)
      const before = JSON.stringify(devCache.get(ws.id)?.dev ?? null)
      devCache.set(ws.id, { dev, at: Date.now() })
      return JSON.stringify(dev) !== before
    } catch (error) {
      orca.log(`dev status failed in ${ws.name}: ${error?.message ?? error}`)
      return false
    }
  }

  // Reads whether a merged request reached the deploy environment, for recent Done cards only. A
  // failure is logged and the previous answer kept. Returns whether the stored answer changed.
  const unsafeLogged = new Set()
  async function refreshDeploy(ws, tool, environment, state) {
    if (!environment) return deployCache.delete(ws.id)
    if (!isSafeEnvironment(environment)) {
      if (!unsafeLogged.has(environment)) {
        unsafeLogged.add(environment)
        orca.log(`Unsafe deploy environment: ${environment.slice(0, 80)}`)
      }
      return deployCache.delete(ws.id)
    }
    const provider = DEV_PROVIDERS[tool]
    const pr = prCache.get(ws.id)?.pr
    const now = Date.now()
    const card = { ...ws, pr }
    // A card that no longer qualifies drops its old line.
    if (!deployEligible(state, card, now)) return deployCache.delete(ws.id)
    const prev = deployCache.get(ws.id)
    const current = prev?.environment === environment ? prev : undefined
    if (!provider || !deployDue(state, card, current, now)) return false
    const before = JSON.stringify(prev?.deploy ?? null)
    try {
      deployCache.set(ws.id, nextDeployEntry(prev, { ...(await readDeploy(ws, provider, environment, pr, knownMergeSha(prev, pr.number))), number: pr.number }, environment, Date.now()))
    } catch (error) {
      orca.log(`deploy status failed in ${ws.name}: ${error?.message ?? error}`)
      deployCache.set(ws.id, nextDeployEntry(prev, undefined, environment, Date.now()))
    }
    return JSON.stringify(deployCache.get(ws.id).deploy) !== before
  }

  let polling = false

  async function pollPrs() {
    if (polling) return
    polling = true
    try {
      const now = Date.now()
      const due = ctx.lastList
        .filter(canCheck)
        .filter((w) => forcedPr.has(w.id) || now - (prCache.get(w.id)?.at ?? 0) > PR_POLL_MS)
        .slice(0, PR_MAX_PER_ROUND)
      if (!due.length) return
      // Null skips dev status for this round (entries are kept), so a failed read never stops the
      // request round.
      let dev = null
      try {
        dev = {
          setting: String((await orca.settings.get('devBranch')) ?? '').trim(),
          state: normalizeState(await orca.storage.get(STORE_KEY))
        }
      } catch (error) {
        orca.log(`dev status failed: ${error?.message ?? error}`)
      }
      let deploy = null
      try {
        deploy = {
          environment: String((await orca.settings.get('deployEnvironment')) ?? '').trim(),
          state: dev?.state ?? normalizeState(await orca.storage.get(STORE_KEY))
        }
      } catch (error) {
        orca.log(`deploy status failed: ${error?.message ?? error}`)
      }
      // After a restart the cache is empty: take the stored status, so `since` carries over.
      if (dev && !devCache.size) {
        for (const [id, value] of Object.entries(dev.state.devStatus)) devCache.set(id, { dev: value, at: 0 })
      }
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
            const startedAt = Date.now()
            const pr = await readReview(ws)
            const before = JSON.stringify(prCache.get(ws.id)?.pr ?? null)
            prCache.set(ws.id, nextPrEntry(prCache.get(ws.id), { pr, startedAt }, Date.now()))
            if (JSON.stringify(pr) !== before) changed = true
            const tool = knownTool(ws)
            if (tool) tools[tool] = 'ok'
            if (dev && await refreshDev(ws, tool, dev.setting, dev.state)) changed = true
            if (deploy && await refreshDeploy(ws, tool, deploy.environment, deploy.state)) changed = true
          } catch (error) {
            prCache.set(ws.id, nextPrEntry(prCache.get(ws.id), null, Date.now()))
            if (error.tool) {
              tools[error.tool] = error.code.endsWith('_missing') ? 'missing' : 'auth'
              if (tools[error.tool] === 'missing') missingNow.add(error.tool)
            }
            else orca.log(`review status failed in ${ws.name}: ${error.message}`)
          }
        }
      })
      await Promise.all(workers)
      const live = new Set(ctx.lastList.map((w) => w.id))
      for (const id of prCache.keys()) if (!live.has(id)) prCache.delete(id)
      for (const id of deployCache.keys()) {
        if (!live.has(id) && deployCache.delete(id)) changed = true
      }
      for (const id of devCache.keys()) {
        if (!live.has(id) && devCache.delete(id)) changed = true
      }
      if (changed) {
        const prs = new Map([...prCache].map(([id, entry]) => [id, entry.pr]))
        const devs = new Map([...devCache].map(([id, entry]) => [id, entry.dev]))
        await withState((s) => {
          // Without this round's dev reads the cache may never have been loaded: keep what is stored.
          if (dev) s.devStatus = Object.fromEntries(devs)
          const merged = applyMerged(s, ctx.lastList, prs)
          return applyOnDev(s, ctx.lastList, devs) || merged
        })
        const withPr = ctx.lastList.map((w) => ({ ...w, pr: prCache.get(w.id)?.pr ?? null, dev: devCache.get(w.id)?.dev ?? null, deploy: deployCache.get(w.id)?.deploy ?? null }))
        void ctx.announce(withPr)
        void requestReviewers(withPr)
      }
    } finally {
      polling = false
    }
  }

  // Fix it, step 1: the request's review comments and failing checks. The panel lists them, the
  // person picks comments (writers' ones are picked by default), reads and edits the prompt, and
  // presses Start; nothing runs before that.
  const findLocal = (workspaceId) => {
    const ws = ctx.lastList.find((w) => w.id === workspaceId)
    if (!ws || !canCheck(ws)) throw Object.assign(new Error('Fix it works for workspaces on this machine only'), { code: 'invalid_params' })
    return ws
  }
  orca.panels.handle('fix.prepare', async ({ workspaceId }) => {
    const ws = findLocal(workspaceId)
    const provider = await providerOf(ws)
    if (!provider) throw Object.assign(new Error('No signed-in GitHub or GitLab for this repo'), { code: 'invalid_params' })
    // The request into the default branch, from the poll's cache or read now (empty after startup).
    let request = prCache.get(ws.id)?.pr
    if (request?.state !== 'OPEN') request = await readReview(ws)
    const feedback = await readFeedback(ws, provider, request?.state === 'OPEN' ? request.number : null)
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
    await relaunch(ctx, ws, agent, text, `Fix it: ${agent} restarted with the review feedback`, 'fix')
    return { ok: true }
  })

  // Rebase it: one click, no dialog. Like Fix it it is a person's click, so it skips the busy
  // check; the request is read again so a stale card cannot rebase a branch with no conflicts.
  orca.panels.handle('rebase.start', async ({ workspaceId, agent }) => {
    if (!START_AGENTS.has(agent)) throw Object.assign(new Error('Unknown agent'), { code: 'invalid_params' })
    const ws = findLocal(workspaceId)
    const pr = await readReview(ws)
    if (pr?.state !== 'OPEN' || !CONFLICT_LABELS.has(pr.label)) throw Object.assign(new Error('No conflicts to rebase'), { code: 'invalid_params' })
    await relaunch(ctx, ws, agent, REBASE_PROMPT, `Rebase it: ${agent} restarted to resolve conflicts`, 'rebase-click', 'Rebase it')
    return { ok: true }
  })

  // Merge from the board: only after the person confirms in the panel. The request is read again
  // first, so a stale card (approval withdrawn, CI turned red) cannot merge.
  orca.panels.handle('review.merge', async ({ workspaceId, method }) => {
    if (!MERGE_METHODS.includes(method)) throw Object.assign(new Error('Unknown merge method'), { code: 'invalid_params' })
    const ws = findLocal(workspaceId)
    const provider = await providerOf(ws)
    if (!provider) throw Object.assign(new Error('No signed-in GitHub or GitLab for this repo'), { code: 'invalid_params' })
    const pr = await readReview(ws)
    const { ok, reasons } = mergeEligibility(pr)
    if (!ok) throw Object.assign(new Error(`Not merged: ${reasons.join('; ')}`), { code: 'conflict' })
    await mergeRequest(ws, provider, pr.number, method)
    const name = `${pr.kind === 'MR' ? 'MR !' : 'PR #'}${pr.number}`
    await withState((state) => {
      addEntry(state, ws.id, `You merged ${name} (${method})`, Date.now(), 'merge-click')
      startWatch(state, ws.id, pr, method, Date.now())
    })
    // Read the new state now, so the card moves to Done without waiting for the next poll.
    prCache.delete(ws.id)
    forcedPr.add(ws.id)
    void pollPrs()
    return { ok: true, name }
  })

  // After a merge from the board: reads the merge commit's CI on the default branch until it is
  // green, red or an hour has passed. One pass at a time; a failed read waits for the next poll.
  let watching = false
  async function pollWatches() {
    if (watching) return
    watching = true
    try {
      const now = Date.now()
      const state = normalizeState(await orca.storage.get(STORE_KEY))
      const due = Object.entries(state.mergeWatches).filter(([, entry]) => watchDue(entry, now))
      for (const [id, entry] of due) {
        const ws = ctx.lastList.find((w) => w.id === id)
        if (!ws || !canCheck(ws)) continue
        let read
        try {
          const provider = await providerOf(ws)
          if (provider) read = await readMainChecks(ws, provider, entry.number, entry.sha)
        } catch (error) {
          orca.log(`merge watch failed in ${ws.name}: ${error?.message ?? error}`)
        }
        const next = nextWatch(entry, read, Date.now())
        await withState((s) => {
          // A newer merge of the same workspace started its own watch meanwhile: leave it alone.
          if (s.mergeWatches[id]?.at !== entry.at) return false
          s.mergeWatches[id] = next
          if (next.state !== entry.state) addEntry(s, id, watchLine(next), Date.now(), 'watch')
        }, next.state !== entry.state)
        if (next.state === 'red' && (await orca.settings.get('notifyCi')) !== false) {
          await orca.host.call('notifications.show', { title: watchLine(next), body: `${ws.name}: open Needs attention to revert it.` })
        }
      }
    } finally {
      watching = false
    }
  }

  // Revert: a person's click on a red default branch. A new task starts in a new workspace of the
  // same project, so the merged card keeps its branch and request. The prompt holds only the
  // merge commit and the request number.
  orca.panels.handle('revert.start', async ({ workspaceId, agent }) => {
    if (!START_AGENTS.has(agent)) throw Object.assign(new Error('Unknown agent'), { code: 'invalid_params' })
    const ws = findLocal(workspaceId)
    if (!ws.projectId) throw Object.assign(new Error('This workspace has no project to start a revert in'), { code: 'invalid_params' })
    const planned = await withState((state) => {
      const watch = state.mergeWatches[ws.id]
      if (watch?.state !== 'red' || !watch.sha) throw Object.assign(new Error('The default branch is not red after this merge'), { code: 'conflict' })
      const board = state.boards.find((b) => belongsTo(b, ws))
      if (!board) throw Object.assign(new Error('This workspace is on no board'), { code: 'conflict' })
      const name = `${watch.kind === 'MR' ? 'MR !' : 'PR #'}${watch.number}`
      const task = createTask(state, board, `Revert ${name}`, null, { priority: 'high' })
      task.description = `The default branch turned red after ${name} merged (commit ${watch.sha.slice(0, 7)}).`
      task.criteria = 'The revert request is open and its CI passes.'
      addEntry(state, task.id, `Task created to revert ${name}`, Date.now(), 'created')
      return { taskId: task.id, boardId: board.id, sha: watch.sha, number: watch.number }
    }, false)
    await ctx.startTask({ taskId: planned.taskId, boardId: planned.boardId, projectId: ws.projectId, agent, name: `revert-${planned.number}`, prompt: revertPrompt(planned.sha, planned.number), open: false, by: 'Revert' })
    await withState((state) => addEntry(state, ws.id, 'Revert started in a new workspace', Date.now(), 'revert-click'))
    return { ok: true }
  })

  return { pollPrs, pollWatches, prChecked, requestReviewers, PR_POLL_MS }
}
