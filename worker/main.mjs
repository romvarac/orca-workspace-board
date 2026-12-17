// The board's worker: reads workspaces from Orca, keeps boards in the plugin's storage, and
// answers the panel. Board rules live in ./board-state.mjs.
import {
  STORE_KEY,
  MAX_BOARDS,
  MAX_TASKS,
  applyAutoReview,
  cleanTaskTitle,
  makeBoard,
  newId,
  normalizeState,
  pruneGone
} from './board-state.mjs'

const REFRESH_DEBOUNCE_MS = 400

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

  async function snapshot() {
    const { workspaces, truncated } = await listWorkspaces()
    const state = await withState((s) => {
      applyAutoReview(s, workspaces)
      if (!truncated) pruneGone(s, workspaces)
      return s
    }, false)
    return { ...state, workspaces, truncated }
  }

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
        if (task) task.col = col
      } else if (typeof cardId === 'string') {
        board.place[cardId] = col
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

  orca.panels.handle('task.add', ({ boardId, title }) =>
    withState((state) => {
      const board = findBoard(state, boardId)
      const clean = cleanTaskTitle(title)
      if (!clean) throw Object.assign(new Error('A task needs a title'), { code: 'invalid_params' })
      if (state.tasks.length >= MAX_TASKS) throw Object.assign(new Error(`At most ${MAX_TASKS} tasks`), { code: 'invalid_params' })
      state.tasks.push({ id: newId('task'), boardId, title: clean, col: board.columns[0].id, createdAt: Date.now() })
      return { ok: true }
    })
  )

  orca.panels.handle('task.delete', ({ taskId }) =>
    withState((state) => {
      state.tasks = state.tasks.filter((t) => t.id !== taskId)
      return { ok: true }
    })
  )

  orca.panels.handle('workspace.open', async ({ workspaceId }) => {
    await orca.host.call('workspace.open', { workspaceId })
    return { ok: true }
  })

  // Agent and workspace changes: apply auto-review now (even with the panel closed), then tell
  // any open panel to redraw. Debounced because one agent turn sends several events.
  let timer = null
  const refresh = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      snapshot()
        .then(() => orca.panels.post('board.changed', {}))
        .catch((error) => orca.log(`refresh failed: ${error?.code ?? ''} ${error?.message ?? error}`))
    }, REFRESH_DEBOUNCE_MS)
  }
  for (const event of ['agent.status.changed', 'workspace.created', 'workspace.removed']) {
    orca.events.on(event, refresh)
  }
}
