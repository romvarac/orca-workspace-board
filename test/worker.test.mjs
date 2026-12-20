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

async function mount({ storage, results, settings }) {
  const host = mockHost({
    storage,
    ...(settings ? { settings } : {}),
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

test('Autopilot never starts a task that belongs to a feature', async () => {
  const storage = storageWith(pilot, [{ ...readyTask('ft', 'Order api', 1), projectId: 'p2' }])
  storage[STORE_KEY].features = [{ id: 'f', boardId: 'b', name: 'Order', contract: 'POST /orders', members: ['ft'], after: {}, createdAt: 1 }]
  const { host, worker } = await mount({
    storage,
    results: { 'workspace.create': { workspaceId: 'wt-1' }, 'workspace.list': { workspaces: [], truncated: false } }
  })
  await worker.request('board.snapshot')
  await settle()

  assert.equal(host.callsOf('workspace.create').length, 0)
  await worker.deactivate()
})

test('Autopilot passes over a feature task and starts the plain ready task', async () => {
  const storage = storageWith(pilot, [{ ...readyTask('ft', 'Order api', 1), projectId: 'p2' }, readyTask('t1', 'Plain one', 2)])
  storage[STORE_KEY].features = [{ id: 'f', boardId: 'b', name: 'Order', contract: '', members: ['ft'], after: {}, createdAt: 1 }]
  const { host, worker } = await mount({
    storage,
    results: { 'workspace.create': { workspaceId: 'wt-1' }, 'workspace.list': { workspaces: [], truncated: false } }
  })
  await worker.request('board.snapshot')
  await settle()

  const calls = host.callsOf('workspace.create')
  assert.equal(calls.length, 1)
  assert.deepEqual([calls[0].name, calls[0].projectId], ['plain-one', 'p1'])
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

const sessions = [
  { sessionId: 's1', agent: 'claude', title: 'Fix login', workspaceId: null, hostId: 'local', branch: 'feat/login', createdAt: 1, updatedAt: 3, messageCount: 4, totalTokens: 1200, running: false },
  { sessionId: 's2', agent: 'claude', title: 'Other work', workspaceId: null, hostId: 'local', branch: 'main', createdAt: 1, updatedAt: 9, messageCount: 2, totalTokens: 300, running: false }
]

test('linking an outside session counts its tokens on the card, and unlinking undoes it', async () => {
  const ws = row('identity:wt2:local:a', 'login')
  const { worker, saved } = await mount({
    storage: storageWith(),
    results: { 'workspace.list': { workspaces: [{ ...ws, branch: 'feat/login' }], truncated: false }, 'agent.listSessions': { sessions, truncated: false } }
  })
  await worker.request('board.snapshot')
  const picker = await worker.request('sessions.list', { workspaceId: ws.id })
  assert.deepEqual(picker.free.map((s) => s.sessionId), ['s1', 's2'])

  await worker.request('sessions.link', { workspaceId: ws.id, sessionId: 's1', linked: true })
  const snap = await worker.request('board.snapshot')
  assert.equal(snap.workspaces[0].usage.tokens, 1200)
  assert.deepEqual(saved().sessionLinks, { s1: ws.id })
  assert.match(saved().activity[ws.id].at(-1).text, /^Linked claude session "Fix login" \(1.2k tokens\)$/)

  await worker.request('sessions.link', { workspaceId: ws.id, sessionId: 's1', linked: false })
  assert.deepEqual(saved().sessionLinks, {})
  await worker.deactivate()
})

test('only a session linked to this card can be resumed in it', async () => {
  const ws = row('identity:wt2:local:a', 'login')
  const { host, worker } = await mount({
    storage: { ...storageWith(), [STORE_KEY]: { ...storageWith()[STORE_KEY], sessionLinks: { s1: ws.id } } },
    results: { 'workspace.list': { workspaces: [ws], truncated: false }, 'agent.listSessions': { sessions, truncated: false }, 'agent.resume': { terminalId: 't1', started: true } }
  })
  await worker.request('board.snapshot')
  await assert.rejects(worker.request('sessions.resume', { workspaceId: ws.id, sessionId: 's2' }), /Link the session to this card first/)
  await worker.request('sessions.resume', { workspaceId: ws.id, sessionId: 's1' })
  assert.deepEqual(host.callsOf('agent.resume'), [{ workspaceId: ws.id, agent: 'claude', sessionId: 's1' }])
  await worker.deactivate()
})

test('a deleted task and a deleted Done record come back with Undo', async () => {
  const storage = storageWith({}, [{ ...readyTask('t1', 'Keep me'), priority: 'high', labels: ['bug'] }])
  storage[STORE_KEY].done.push({ id: 'd1', boardId: 'b', workspaceId: 'w', name: 'old', project: '', branch: '', removedAt: 5, tokens: 10 })
  const { worker, saved } = await mount({ storage, results: { 'workspace.list': { workspaces: [], truncated: false } } })

  const { task } = await worker.request('task.delete', { taskId: 't1' })
  assert.deepEqual(saved().tasks, [])
  await worker.request('task.restore', { task })
  assert.deepEqual(saved().tasks.map((t) => [t.id, t.title, t.priority, t.labels]), [['t1', 'Keep me', 'high', ['bug']]])
  await worker.request('task.restore', { task })
  assert.equal(saved().tasks.length, 1)

  const { record } = await worker.request('done.delete', { doneId: 'd1' })
  await worker.request('done.restore', { record })
  assert.deepEqual(saved().done.map((d) => [d.id, d.tokens]), [['d1', 10]])
  await assert.rejects(worker.request('task.restore', { task: { ...task, id: 'x', boardId: 'gone' } }), /board is gone/)
  await worker.deactivate()
})

import { BEFORE_RESTORE_KEY, RESTORE_STAGING_KEY, makeBackup, readBackup } from '../worker/backup.mjs'

test('restoring a backup replaces the boards, and the restore can be undone', async () => {
  const mine = storageWith({ name: 'Mine' }, [readyTask('t1', 'Current task')])
  const backup = makeBackup(normalizeState({ boards: [{ id: 'old', name: 'From backup' }], tasks: [{ id: 'bt', boardId: 'old', title: 'Backed up' }] }), 0)
  const { host, worker, saved } = await mount({ storage: { ...mine, [RESTORE_STAGING_KEY]: backup }, results: { 'workspace.list': { workspaces: [], truncated: false } } })

  const { summary } = await worker.request('backup.restore')
  assert.deepEqual([summary.boards, summary.tasks], [1, 1])
  assert.deepEqual(saved().boards.map((b) => b.name), ['From backup'])
  assert.equal(host.data().storage[RESTORE_STAGING_KEY], undefined)
  assert.equal((await worker.request('backup.info')).canUndoRestore, true)

  await worker.request('backup.revert')
  assert.deepEqual(saved().boards.map((b) => b.name), ['Mine'])
  assert.deepEqual(saved().tasks.map((t) => t.title), ['Current task'])
  assert.equal(host.data().storage[BEFORE_RESTORE_KEY], undefined)
  await worker.deactivate()
})

test('a file that is not a backup is refused and changes nothing', async () => {
  const { worker, saved } = await mount({ storage: { ...storageWith({ name: 'Mine' }), [RESTORE_STAGING_KEY]: { hello: 'world' } }, results: { 'workspace.list': { workspaces: [], truncated: false } } })
  await assert.rejects(worker.request('backup.restore'), /not a Workspace Board backup/)
  assert.deepEqual(saved().boards.map((b) => b.name), ['Mine'])
  assert.equal(readBackup({ format: 'workspace-board-backup', formatVersion: 9, state: {} }).error.includes('format 9'), true)
  assert.equal(readBackup({ format: 'workspace-board-backup', formatVersion: 1, state: { boards: [] } }).error, 'This backup has no boards in it.')
  await worker.deactivate()
})

test('a restored backup file never leaves Autopilot on, and names boards to check', async () => {
  const backup = makeBackup(normalizeState({ boards: [{ id: 'x', name: 'Theirs', autopilot: true, promptTemplate: 'Do something else' }] }), 0)
  const { worker, saved } = await mount({ storage: { ...storageWith({ name: 'Mine' }), [RESTORE_STAGING_KEY]: backup }, results: { 'workspace.list': { workspaces: [], truncated: false } } })
  const { summary } = await worker.request('backup.restore')
  assert.deepEqual([summary.autopilotBoards, summary.customPromptBoards], [['Theirs'], ['Theirs']])
  assert.equal(saved().boards[0].autopilot, false)
  await worker.deactivate()
})

test('the restore preview names boards with stations', () => {
  const made = normalizeState({ boards: [{ id: 'x', name: 'Stationed', columns: [{ id: 'c1', name: 'One' }], stations: [{ col: 'c1', agent: 'claude', prompt: 'ok' }] }, { id: 'y', name: 'Plain' }] })
  assert.deepEqual(readBackup(makeBackup(made, 0)).summary.stationBoards, ['Stationed'])
})

test('the restore preview names boards whose features carry a contract', () => {
  const made = normalizeState({
    boards: [{ id: 'x', name: 'Contracted' }, { id: 'y', name: 'Blank' }, { id: 'z', name: 'None' }],
    features: [
      { id: 'f1', boardId: 'x', name: 'Order', contract: 'POST /orders', members: ['a', 'b'], createdAt: 1 },
      { id: 'f2', boardId: 'y', name: 'Empty', contract: '  ', members: ['c', 'd'], createdAt: 1 }
    ]
  })
  assert.deepEqual(readBackup(makeBackup(made, 0)).summary.featureContractBoards, ['Contracted'])
})

test('the worker keeps the first state of each day, and a day can be restored', async () => {
  const { host, worker, saved } = await mount({ storage: storageWith({ name: 'Morning' }), results: { 'workspace.list': { workspaces: [], truncated: false } } })
  await worker.request('board.snapshot')
  const days = await worker.request('backup.days')
  assert.equal(days.length, 1)
  assert.deepEqual([days[0].boards, host.data().storage['daily-backups'][0].state.boards[0].name], [1, 'Morning'])

  const id = saved().boards[0].id
  await worker.request('board.save', { boardId: id, board: { ...saved().boards[0], name: 'Renamed later' } })
  await worker.request('backup.restoreDay', { day: days[0].day })
  assert.equal(saved().boards[0].name, 'Morning')
  await assert.rejects(worker.request('backup.restoreDay', { day: '1999-01-01' }), /no backup from that day/)
  await worker.deactivate()
})

test('a task added from a template gets its details, and saving a name again replaces it', async () => {
  const { worker, saved } = await mount({ storage: storageWith(), results: { 'workspace.list': { workspaces: [], truncated: false } } })
  const { templateId } = await worker.request('template.save', { template: { name: 'Bug', description: 'Steps to reproduce', criteria: 'A test covers it', priority: 'high', labels: ['bug'] } })
  const again = await worker.request('template.save', { template: { name: 'bug', description: 'Newer steps', criteria: 'A test covers it', labels: ['bug'] } })
  assert.deepEqual([again.templateId, again.replaced, saved().templates.length], [templateId, true, 1])

  await worker.request('task.add', { boardId: 'b', title: 'Login breaks', labels: ['ui'], templateId })
  const task = saved().tasks.at(-1)
  assert.deepEqual([task.title, task.description, task.criteria, task.priority, task.labels], ['Login breaks', 'Newer steps', 'A test covers it', 'medium', ['bug', 'ui']])
  assert.equal(saved().activity[task.id].at(-1).text, 'Task created from template "bug"')

  await worker.request('template.delete', { templateId })
  await assert.rejects(worker.request('task.add', { boardId: 'b', title: 'X', templateId }), /template no longer exists/)
  await worker.deactivate()
})

test('a board default template fills new tasks unless another or none is asked for', async () => {
  const { worker, saved } = await mount({ storage: storageWith(), results: { 'workspace.list': { workspaces: [], truncated: false } } })
  const { templateId } = await worker.request('template.save', { template: { name: 'Feature', criteria: 'Demo it', labels: ['feat'] } })
  await worker.request('board.save', { boardId: 'b', board: { ...saved().boards[0], defaultTemplateId: templateId } })

  await worker.request('task.add', { boardId: 'b', title: 'Uses default' })
  await worker.request('task.add', { boardId: 'b', title: 'Asks for none', templateId: '' })
  const [withDefault, without] = saved().tasks.slice(-2)
  assert.deepEqual([withDefault.criteria, withDefault.labels], ['Demo it', ['feat']])
  assert.deepEqual([without.criteria, without.labels], ['', []])

  // A deleted default template is skipped, not an error.
  await worker.request('template.delete', { templateId })
  await worker.request('task.add', { boardId: 'b', title: 'After delete' })
  assert.equal(saved().tasks.at(-1).criteria, '')
  await worker.deactivate()
})

test('a template that repeats today adds its task once when the worker starts', async () => {
  const today = new Date()
  const storage = storageWith()
  storage[STORE_KEY].templates = [{ id: 'tpl', name: 'Weekly deps bump', criteria: 'CI green', repeat: { kind: 'weekly', day: today.getDay() }, repeatBoardId: 'b', lastRun: '' }]
  const { worker, saved } = await mount({ storage, results: { 'workspace.list': { workspaces: [], truncated: false } } })
  await worker.request('board.snapshot')
  const added = saved().tasks.filter((t) => t.title === 'Weekly deps bump')
  assert.equal(added.length, 1)
  assert.equal(added[0].criteria, 'CI green')
  assert.match(saved().activity[added[0].id][0].text, /^Added by the template "Weekly deps bump", which repeats every /)
  assert.match(saved().templates[0].lastRun, /^\d{4}-\d{2}-\d{2}$/)
  await worker.deactivate()
})

test('notes and due dates stay with a card from task to workspace to Removed record', async () => {
  const ws = row('identity:wt2:local:a', 'login')
  const { worker, saved } = await mount({ storage: storageWith({}, [readyTask('t1', 'Login')]), results: { 'workspace.list': { workspaces: [ws], truncated: false } } })
  await worker.request('board.snapshot')
  await worker.request('task.update', { taskId: 't1', due: '2026-12-24' })
  await worker.request('card.note', { cardId: 't1', text: 'Ask Ana about the SSO edge case' })
  assert.deepEqual([saved().tasks[0].due, saved().tasks[0].notes.map((n) => n.text)], ['2026-12-24', ['Ask Ana about the SSO edge case']])
  assert.equal(saved().activity.t1.at(-1).text, 'Note: Ask Ana about the SSO edge case')

  await worker.request('card.note', { cardId: ws.id, text: 'Waiting on design' })
  await worker.request('card.due', { cardId: ws.id, due: '2026-12-31' })
  assert.deepEqual(saved().cardMeta[ws.id].due, '2026-12-31')
  const noteId = saved().cardMeta[ws.id].notes[0].id
  await worker.request('card.noteDelete', { cardId: ws.id, noteId })
  await worker.request('card.due', { cardId: ws.id, due: '' })
  assert.equal(saved().cardMeta[ws.id], undefined)
  await assert.rejects(worker.request('card.note', { cardId: 'nobody', text: 'x' }), /no longer exists/)
  await worker.deactivate()
})

test('the morning digest is sent once a day when its time has passed, and never when off', async () => {
  const quiet = await mount({ storage: storageWith(), results: { 'workspace.list': { workspaces: [], truncated: false } } })
  await quiet.worker.request('board.snapshot')
  await settle(20)
  assert.equal(quiet.host.callsOf('notifications.show').length, 0)
  await quiet.worker.deactivate()

  const storage = storageWith({}, [{ ...readyTask('t1', 'Invoice export'), due: '2000-01-01' }])
  const { host, worker } = await mount({ storage, settings: { digestTime: '00:00' }, results: { 'workspace.list': { workspaces: [], truncated: false } } })
  await worker.request('board.snapshot')
  await settle(20)
  const sent = host.callsOf('notifications.show')
  assert.equal(sent.length, 1)
  assert.match(sent[0].title, /^Board: 1 overdue$/)
  assert.match(host.data().storage['digest-last'], /^\d{4}-\d{2}-\d{2}$/)
  await worker.deactivate()

  // Started again the same day: already sent.
  const again = await mount({ storage: host.data().storage, settings: { digestTime: '00:00' }, results: { 'workspace.list': { workspaces: [], truncated: false } } })
  await again.worker.request('board.snapshot')
  await settle(20)
  assert.equal(again.host.callsOf('notifications.show').length, 0)
  await again.worker.deactivate()
})

test('splitting a task turns its chosen steps into tasks, chained when asked', async () => {
  const big = { ...readyTask('t1', 'Payments'), priority: 'high', labels: ['pay'], due: '2026-12-31',
    checklist: [{ text: 'Add Stripe client', done: false }, { text: 'Webhook handler', done: false }, { text: 'Docs', done: true }] }
  const { worker, saved } = await mount({ storage: storageWith({}, [big]), results: { 'workspace.list': { workspaces: [], truncated: false } } })
  const { taskIds } = await worker.request('task.split', { taskId: 't1', chain: true })
  const [first, second] = taskIds.map((id) => saved().tasks.find((t) => t.id === id))
  assert.deepEqual([first.title, first.priority, first.labels, first.due, first.blockedBy], ['Add Stripe client', 'high', ['pay'], '2026-12-31', []])
  assert.deepEqual([second.title, second.blockedBy], ['Webhook handler', [first.id]])
  assert.deepEqual(saved().tasks.find((t) => t.id === 't1').checklist.map((c) => c.text), ['Docs'])
  await assert.rejects(worker.request('task.split', { taskId: 't1' }), /no open checklist steps/)
  await worker.deactivate()
})

test('search everything answers with each card\'s board name', async () => {
  const { worker } = await mount({ storage: storageWith({ name: 'Mine' }, [{ ...readyTask('t1', 'Payments'), description: 'Stripe webhook retries' }]), results: { 'workspace.list': { workspaces: [], truncated: false } } })
  const [hit] = await worker.request('search.all', { query: 'webhook' })
  assert.deepEqual([hit.name, hit.where, hit.boardName], ['Payments', 'description', 'Mine'])
  await worker.deactivate()
})

test('split takes only the open steps, even when a ticked step has the same text', async () => {
  const task = { ...readyTask('t1', 'Release'), checklist: [{ text: 'Run tests', done: true }, { text: 'Run tests', done: false }, { text: 'Tag it', done: false }] }
  const { worker, saved } = await mount({ storage: storageWith({}, [task]), results: { 'workspace.list': { workspaces: [], truncated: false } } })
  const { taskIds } = await worker.request('task.split', { taskId: 't1' })
  assert.deepEqual(taskIds.map((id) => saved().tasks.find((t) => t.id === id).title), ['Run tests', 'Tag it'])
  assert.deepEqual(saved().tasks.find((t) => t.id === 't1').checklist, [{ text: 'Run tests', done: true }])
  await worker.deactivate()
})

test('split works on a step typed with double spaces', async () => {
  const { worker, saved } = await mount({ storage: storageWith({}, [readyTask('t1', 'Pay')]), results: { 'workspace.list': { workspaces: [], truncated: false } } })
  // The panel saves first; storage squeezes the spaces. The split must still find the step.
  await worker.request('task.update', { taskId: 't1', checklist: [{ text: 'Add  Stripe client', done: false }] })
  const { taskIds } = await worker.request('task.split', { taskId: 't1' })
  assert.equal(saved().tasks.find((t) => t.id === taskIds[0]).title, 'Add Stripe client')
  await worker.deactivate()
})

test('feature.start skips a member whose blocker sibling was started earlier in the same call', async () => {
  const tasks = [
    { ...readyTask('ta', 'Order api'), projectId: 'p1' },
    { ...readyTask('tb', 'Order web'), projectId: 'p2', blockedBy: ['ta'] }
  ]
  const storage = storageWith({}, tasks)
  storage[STORE_KEY].features = [{ id: 'f', boardId: 'b', name: 'Order', contract: '', members: ['ta', 'tb'], after: {}, createdAt: 1 }]
  const { host, worker } = await mount({
    storage,
    results: {
      'project.list': { projects: [{ id: 'p1', name: 'api', kind: 'git', hostId: 'local', path: '/a' }, { id: 'p2', name: 'web', kind: 'git', hostId: 'local', path: '/w' }], truncated: false },
      'workspace.create': { workspaceId: 'wt-a' },
      'workspace.list': { workspaces: [row('identity:wt2:local:wt-a', 'order-api')], truncated: false }
    }
  })
  const result = await worker.request('feature.start', { featureId: 'f', agent: 'claude' })

  assert.deepEqual(result, { started: ['Order api'], skipped: [{ name: 'Order web', reason: 'Blocked by Order api' }] })
  assert.equal(host.callsOf('workspace.create').length, 1)
  assert.equal(host.callsOf('workspace.create')[0].name, 'order-api')
  await worker.deactivate()
})
