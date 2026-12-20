// The board's worker: reads workspaces from Orca, keeps boards in the plugin's storage, and
// answers the panel. This file holds what every part shares (the write queue, the workspace list,
// request status) and wires the parts in ./handlers together. Board rules live in ./board-state.mjs.
import {
  STORE_KEY,
  START_AGENTS as START_AGENT_LIST,
  applyAgentStarts,
  applyAutoReview,
  archiveRemoved,
  normalizeState,
  pruneDone,
  pruneGone,
  rememberWorkspaces
} from './board-state.mjs'
import { pruneActivity } from './activity.mjs'
import { autopilotStatus, localDay } from './autopilot.mjs'
import { installFeatures } from './handlers/features.mjs'
import { rollup } from './features.mjs'
import { installTaskHandlers } from './handlers/tasks.mjs'
import { installStart } from './handlers/start.mjs'
import { installReview } from './handlers/review.mjs'
import { installLoop } from './handlers/loop.mjs'
import { installDrawer } from './handlers/drawer.mjs'
import { installAnnounce } from './handlers/announce.mjs'
import { installUsage } from './handlers/usage.mjs'
import { installBackup } from './handlers/backup.mjs'
import { installSilence } from './handlers/silence.mjs'
import { SILENCE_CHECK_MS } from './silence.mjs'
import { DIGEST_LAST_KEY, buildDigest, digestIsDue } from './digest.mjs'

const REFRESH_DEBOUNCE_MS = 400
// The status bar keeps this worker running, so a light refresh keeps its counts current.
const STATUS_REFRESH_MS = 60 * 1000
// How often open merge watches are checked; each one reads CI at most every 5 minutes.
const WATCH_TICK_MS = 60 * 1000
// How often the worker checks whether the morning digest is due.
const DIGEST_CHECK_MS = 5 * 60 * 1000
// How often the worker checks whether today's automatic backup is taken.
const DAILY_BACKUP_CHECK_MS = 60 * 60 * 1000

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

  // What the parts share. `lastList` is the newest workspace list; `prCache`, `forcedPr` and
  // `tools` hold pull and merge request status, read in the background by ./handlers/review.mjs.
  const ctx = {
    orca,
    withState,
    listWorkspaces,
    lastList: [],
    prCache: new Map(), // workspace id -> { pr, at, okAt }, see nextPrEntry in ./handlers/review.mjs
    devCache: new Map(), // workspace id -> { dev, at }
    deployCache: new Map(), // workspace id -> { deploy, environment, at }, see worker/deploy-status.mjs
    forcedPr: new Set(),
    // Each workspace's latest finished agent turn: workspace id -> { outcome, at, terminalId }.
    finishes: new Map(),
    // Per working workspace: { hash, since } of its agent's terminal output, see ./handlers/silence.mjs.
    silence: new Map(),
    // Each tool's state as the board shows it: unknown, ok, missing or auth (signed out).
    tools: { gh: 'unknown', glab: 'unknown' },
    START_AGENTS: new Set(START_AGENT_LIST),
    findBoard: (state, boardId) => {
      const board = state.boards.find((b) => b.id === boardId)
      if (!board) throw Object.assign(new Error('That board no longer exists'), { code: 'conflict' })
      return board
    },
    hasColumn: (board, col) => board.columns.some((c) => c.id === col)
  }
  const { announce } = installAnnounce(ctx)
  ctx.announce = announce
  const { pollPrs, pollWatches, prChecked, requestReviewers, PR_POLL_MS } = installReview(ctx)
  ctx.pollPrs = pollPrs
  const { startTask, runAutopilot } = installStart(ctx)
  ctx.startTask = startTask
  ctx.runLoop = installLoop(ctx).runLoop
  const { runRepeats } = installTaskHandlers(ctx)
  installDrawer(ctx)
  installFeatures(ctx)
  const { dailyBackup } = installBackup(ctx)
  const { checkSilence } = installSilence(ctx)
  // The day's backup comes first, so it holds the boards from before any recurring task is added.
  void dailyBackup().then(runRepeats)
  every(DAILY_BACKUP_CHECK_MS, () => { void dailyBackup().then(runRepeats) })
  const { refreshUsage, usageIsStale } = installUsage(ctx)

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
      archiveRemoved(s, removals, ctx.usage)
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
    ctx.lastList = workspaces
    if (!truncated) {
      const listed = new Set(workspaces.map((w) => w.id))
      for (const id of ctx.finishes.keys()) if (!listed.has(id)) ctx.finishes.delete(id)
    }
    void pollPrs()
    // History is fetched per card by the drawer; the whole log could pass the 1 MiB answer cap.
    // Dev status already rides on each workspace.
    const { lastSeen, activity, devStatus, mergeWatches, ...forPanel } = state
    void refreshUsage()
    const withPr = workspaces.map((w) => ({ ...w, pr: ctx.prCache.get(w.id)?.pr ?? null, dev: ctx.devCache.get(w.id)?.dev ?? null, deploy: ctx.deployCache.get(w.id)?.deploy ?? null, watch: mergeWatches[w.id] ?? null, prChecked: prChecked(w), prReadAt: ctx.prCache.get(w.id)?.okAt ?? null, usage: ctx.usage.get(w.id) ?? null, silentSince: w.status?.state === 'working' ? ctx.silence.get(w.id)?.since ?? null : null }))
    void announce(withPr)
    void requestReviewers(withPr)
    void runAutopilot(workspaces, truncated)
    void ctx.runLoop(withPr)
    const autopilot = Object.fromEntries(state.boards.map((b) => {
      const { state: mode, reason, today, cap } = autopilotStatus(state, b, workspaces, Date.now(), truncated)
      return [b.id, { mode, reason, today, cap }]
    }))
    const features = state.features.map((f) => ({ ...f, rollup: rollup(state, f, withPr) }))
    return { ...forPanel, features, workspaces: withPr, truncated, tools: ctx.tools, autopilot }
  }

  orca.panels.handle('board.snapshot', () => snapshot())

  // The morning digest: once a day, at or after the time set in the plugin's settings. The day is
  // recorded before sending, so a failed send is not retried every few minutes.
  async function maybeDigest() {
    const now = Date.now()
    if (!digestIsDue(await orca.settings.get('digestTime'), await orca.storage.get(DIGEST_LAST_KEY), now)) return
    await orca.storage.set(DIGEST_LAST_KEY, localDay(now))
    await orca.host.call('notifications.show', buildDigest(await snapshot(), now))
  }
  const digest = () => { void maybeDigest().catch((e) => orca.log(`digest failed: ${e.message}`)) }
  digest()
  every(DIGEST_CHECK_MS, digest)
  every(STATUS_REFRESH_MS, () => { void snapshot().catch((e) => orca.log(`status refresh failed: ${e.message}`)) })
  every(SILENCE_CHECK_MS, () => { void checkSilence().catch((e) => orca.log(`silence check failed: ${e.message}`)) })
  every(PR_POLL_MS, () => { void pollPrs().catch((e) => orca.log(`PR poll failed: ${e.message}`)) })
  // Each watch reads at most every 5 minutes (merge-watch.mjs); checking each minute keeps that on time.
  every(WATCH_TICK_MS, () => { void pollWatches().catch((e) => orca.log(`merge watch failed: ${e.message}`)) })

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
    if (id && state === 'done') {
      // `at` is on the worker's clock, like the PR cache's read times it is compared with.
      ctx.finishes.set(id, { outcome: event.mainAgent?.outcome ?? '', at: event.receivedAt ?? Date.now(), terminalId: event.terminalId ?? null })
      ctx.forcedPr.add(id)
      usageIsStale()
    }
    refresh()
  })
  orca.events.on('workspace.removed', (event) => {
    const id = event.workspaceListId ?? event.workspaceId
    if (id) pendingRemovals.set(id, Date.now())
    refresh()
  })
  orca.events.on('workspace.created', refresh)
}
