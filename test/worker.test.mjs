// The worker against a stand-in Orca (`orca/testing`): races and failures around Start, Autopilot
// and notifications. Run with `orca plugin test .` (plain `node --test` cannot load orca/testing).
import { hostError, mockHost, mountWorker, test } from 'orca/testing'
import assert from 'node:assert/strict'
import { STORE_KEY, normalizeState } from '../worker/board-state.mjs'

const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms))

const row = (id, name, state = 'working') => ({
  id,
  kind: 'worktree',
  name,
  project: 'web',
  projectId: 'p1',
  path: `/repos/${name}`,
  branch: `feat/${name}`,
  // On an SSH host, so the worker does not run gh or git during the test.
  hostId: 'ssh:box',
  status: { state, unread: false, terminalCount: 1, lastActivityAt: 1 }
})

const readyTask = (id, title, createdAt = 1) => ({ id, boardId: 'b', title, createdAt, description: 'Do it.', criteria: 'Tests pass.' })

function storageWith(board = {}, tasks = []) {
  return { [STORE_KEY]: normalizeState({ boards: [{ id: 'b', name: 'Team', ...board }], tasks }) }
}

async function mount({ storage, results }) {
  const host = mockHost({
    storage,
    results: { 'notifications.show': { delivered: true }, 'statusBar.update': { ok: true }, ...results }
  })
  const worker = await mountWorker(await import('../worker/main.mjs'), { host })
  return { host, worker, saved: () => normalizeState(host.data().storage[STORE_KEY]) }
}

test('one task cannot be started twice at the same time', async () => {
  let created = 0
  const { host, worker, saved } = await mount({
    storage: storageWith({}, [readyTask('t1', 'Add login')]),
    results: {
      'workspace.create': async () => { created++; await settle(60); return { workspaceId: 'wt-1' } },
      'workspace.list': { workspaces: [row('identity:wt2:local:wt-1', 'add-login')], truncated: false }
    }
  })
  const start = { taskId: 't1', boardId: 'b', projectId: 'p1', agent: 'claude', name: 'add-login', prompt: 'x' }
  const [first, second] = await Promise.allSettled([worker.request('task.start', start), worker.request('task.start', start)])

  assert.equal(created, 1)
  assert.equal(host.callsOf('workspace.create').length, 1)
  assert.equal(first.status, 'fulfilled')
  assert.equal(second.status, 'rejected')
  assert.match(String(second.reason?.message), /already starting|no longer exists/)
  assert.deepEqual(saved().tasks, [])
  assert.deepEqual(saved().boards[0].pinned, ['identity:wt2:local:wt-1'])
  await worker.deactivate()
})

test('a task whose workspace was created is removed even when the next step fails', async () => {
  const { worker, saved } = await mount({
    storage: storageWith({}, [readyTask('t1', 'Add login')]),
    results: {
      'workspace.create': { workspaceId: 'wt-9' },
      'workspace.list': () => { throw hostError('unavailable', 'Orca is busy') }
    }
  })
  const result = await worker.request('task.start', { taskId: 't1', boardId: 'b', projectId: 'p1', agent: 'claude', name: 'add-login', prompt: 'x' })

  assert.deepEqual(result, { workspaceId: 'wt-9' })
  assert.deepEqual(saved().tasks, [])
  assert.deepEqual(saved().activity['wt-9'].map((e) => e.text), ['Started as workspace add-login with claude', 'Moved to In progress (task started)'])
  await worker.deactivate()
})

test('a started task is never matched to an older workspace by name', async () => {
  const { worker, saved } = await mount({
    storage: storageWith({}, [readyTask('t1', '修复登录')]),
    results: {
      'workspace.create': { workspaceId: 'brand-new' },
      'workspace.list': { workspaces: [row('identity:wt2:local:older', 'task')], truncated: false }
    }
  })
  const { workspaceId } = await worker.request('task.start', { taskId: 't1', boardId: 'b', projectId: 'p1', agent: 'claude', name: 'task', prompt: 'x' })

  assert.equal(workspaceId, 'brand-new')
  assert.deepEqual(saved().boards[0].pinned, ['brand-new'])
  await worker.deactivate()
})

const pilot = { autopilot: true, defaultProjectId: 'p1', defaultAgent: 'claude', autopilotCap: 5 }

test('a failed Autopilot start pauses the board instead of trying every task', async () => {
  const { host, worker, saved } = await mount({
    storage: storageWith(pilot, [readyTask('t1', 'One', 1), readyTask('t2', 'Two', 2), readyTask('t3', 'Three', 3)]),
    results: {
      'workspace.create': () => { throw hostError('invalid_params', 'No such project') },
      'workspace.list': { workspaces: [], truncated: false }
    }
  })
  await worker.request('board.snapshot')
  await settle()
  for (let i = 0; i < 3; i++) {
    await worker.request('board.snapshot')
    await settle()
  }

  assert.equal(host.callsOf('workspace.create').length, 1)
  assert.ok(saved().boards[0].autopilotPauseUntil > Date.now())
  const snap = await worker.request('board.snapshot')
  assert.equal(snap.autopilot.b.mode, 'paused')
  await worker.deactivate()
})

test('Autopilot starts nothing while the workspace list is cut short', async () => {
  const { host, worker } = await mount({
    storage: storageWith(pilot, [readyTask('t1', 'One')]),
    results: {
      'workspace.create': { workspaceId: 'wt-1' },
      'workspace.list': { workspaces: [row('identity:wt2:local:a', 'a')], truncated: true }
    }
  })
  const snap = await worker.request('board.snapshot')
  await settle()

  assert.equal(host.callsOf('workspace.create').length, 0)
  assert.match(snap.autopilot.b.reason, /incomplete/)
  await worker.deactivate()
})

test('two refreshes at once announce a change only once', async () => {
  let state = 'working'
  const { host, worker } = await mount({
    storage: storageWith(),
    results: { 'workspace.list': () => ({ workspaces: [row('identity:wt2:local:a', 'a', state)], truncated: false }) }
  })
  await worker.request('board.snapshot')
  await settle()
  state = 'permission'
  await Promise.all([worker.request('board.snapshot'), worker.request('board.snapshot'), worker.request('board.snapshot')])
  await settle()

  const needsYou = host.callsOf('notifications.show').filter((p) => p.title === 'An agent needs you')
  assert.equal(needsYou.length, 1)
  await worker.deactivate()
})

test('Start refuses a task whose blockers are not done, naming them', async () => {
  const { host, worker } = await mount({
    storage: storageWith({}, [readyTask('api', 'Build API'), { ...readyTask('ui', 'Build UI', 2), blockedBy: ['api'] }]),
    results: { 'workspace.create': { workspaceId: 'wt-1' }, 'workspace.list': { workspaces: [], truncated: false } }
  })
  await assert.rejects(
    worker.request('task.start', { taskId: 'ui', boardId: 'b', projectId: 'p1', agent: 'claude', name: 'ui', prompt: 'x' }),
    /Blocked by Build API/
  )
  assert.equal(host.callsOf('workspace.create').length, 0)
  await worker.deactivate()
})

test('saving blockers that would wait in a circle is refused', async () => {
  const { worker, saved } = await mount({
    storage: storageWith({}, [{ ...readyTask('a', 'A'), blockedBy: ['b'] }, readyTask('b', 'B', 2)]),
    results: { 'workspace.list': { workspaces: [], truncated: false } }
  })
  await assert.rejects(worker.request('task.update', { taskId: 'b', title: 'B', blockedBy: ['a'] }), /circle/)
  await worker.request('task.update', { taskId: 'b', title: 'B', blockedBy: [] })
  assert.deepEqual(saved().tasks.find((t) => t.id === 'a').blockedBy, ['b'])
  await worker.deactivate()
})

test('a quick-added task keeps its priority, labels and blockers, cleaned', async () => {
  const { worker, saved } = await mount({
    storage: storageWith({}, [readyTask('api', 'Build API')]),
    results: { 'workspace.list': { workspaces: [], truncated: false } }
  })
  const { taskId } = await worker.request('task.add', { boardId: 'b', title: 'Build UI', priority: 'high', labels: ['#Web', 'web', '--x'], blockedBy: ['api', 'api'] })
  const task = saved().tasks.find((t) => t.id === taskId)
  assert.deepEqual([task.priority, task.labels, task.blockedBy], ['high', ['web'], ['api']])
  await worker.deactivate()
})
