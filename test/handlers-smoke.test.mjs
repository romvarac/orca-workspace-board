// Calls every panel request once against Orca's stand-in host. Refusals such as "not ready" are
// fine; a missing name or method (a slip when moving code between files) fails the test.
import assert from 'node:assert/strict'
import { mockHost, mountWorker, test } from 'orca/testing'
import { STORE_KEY, normalizeState } from '../worker/board-state.mjs'

const row = { id: 'w1', kind: 'worktree', name: 'w', project: 'p', projectId: 'p1', path: '/nope', branch: 'feat/x', hostId: 'local', status: { state: 'done', unread: false, terminalCount: 1, lastActivityAt: 1 } }

test('every panel request runs without a missing name or method', async () => {
  const host = mockHost({
    storage: { [STORE_KEY]: normalizeState({ boards: [{ id: 'b', name: 'B', reviewers: 'ana' }], tasks: [{ id: 't', boardId: 'b', title: 'T' }], done: [{ id: 'd', boardId: 'b', workspaceId: 'gone', name: 'g', removedAt: Date.now() }] }) },
    results: {
      'workspace.list': { workspaces: [row], truncated: false },
      'project.list': { projects: [{ id: 'p1', name: 'p', kind: 'git', hostId: 'local', path: '/x' }], truncated: false },
      'terminal.list': { terminals: [{ id: 'term1', title: 'shell' }], truncated: false },
      'terminal.read': { lines: ['hi'], truncated: false },
      'terminal.sendText': { accepted: true },
      'agents.list': { agents: [] },
      'workspace.open': { opened: true },
      'notifications.show': { delivered: true },
      'statusBar.update': { ok: true }
    }
  })
  const worker = await mountWorker(await import('../worker/main.mjs'), { host })
  const calls = [
    ['board.snapshot', {}],
    ['board.move', { boardId: 'b', cardId: 't', kind: 'task', col: 'testing' }],
    ['board.move', { boardId: 'b', cardId: 'w1', kind: 'ws', col: 'in-review' }],
    ['board.save', { board: { name: 'New' } }],
    ['board.pin', { boardId: 'b', workspaceId: 'w1', pinned: true }],
    ['task.add', { boardId: 'b', title: 'X' }],
    ['task.update', { taskId: 't', title: 'T2', labels: ['a'] }],
    ['done.delete', { doneId: 'd' }],
    ['done.restore', { record: { id: 'd', boardId: 'b', workspaceId: 'gone', name: 'g', removedAt: 1 } }],
    ['sessions.list', { workspaceId: 'w1' }],
    ['projects.list', {}],
    ['board.standup', { boardId: 'b', hours: 24 }],
    ['board.releaseNotes', { boardId: 'b', from: '2026-12-01', to: '2026-12-20' }],
    ['board.stats', { boardId: 'b' }],
    ['backup.info', {}],
    ['backup.days', {}],
    ['search.all', { query: 'login' }],
    ['task.split', { taskId: 't' }],
    ['card.note', { cardId: 't', text: 'n' }],
    ['card.due', { cardId: 't', due: '2026-12-24' }],
    ['card.noteDelete', { cardId: 't', noteId: 'none' }],
    ['template.delete', { templateId: 'none' }],
    ['card.activity', { cardId: 't' }],
    ['workspace.open', { workspaceId: 'w1' }],
    ['card.details', { workspaceId: 'w1' }],
    ['card.output', { workspaceId: 'w1', terminalId: 'term1' }],
    ['card.reply', { workspaceId: 'w1', terminalId: 'term1', text: 'ok' }],
    ['card.resume', { workspaceId: 'w1', sessionId: 's' }],
    ['fix.prepare', { workspaceId: 'w1' }],
    ['fix.start', { workspaceId: 'w1', agent: 'claude', prompt: 'p' }],
    ['rebase.start', { workspaceId: 'w1', agent: 'claude' }],
    ['review.merge', { workspaceId: 'w1', method: 'squash' }],
    ['revert.start', { workspaceId: 'w1', agent: 'claude' }],
    ['task.start', { taskId: 't', boardId: 'b', projectId: 'p1', agent: 'claude', name: 'n' }],
    ['feature.create', { boardId: 'b', name: 'F', contract: 'c', projectIds: ['p1', 'p1'] }],
    ['feature.update', { featureId: 'none', name: 'F', contract: 'c' }],
    ['feature.delete', { featureId: 'none' }],
    ['feature.mergeAll', { featureId: 'none', method: 'squash' }],
    ['task.delete', { taskId: 't' }],
    ['task.restore', { task: { id: 't', boardId: 'b', title: 'T' } }],
    ['board.delete', { boardId: 'b' }]
  ]
  const bad = []
  for (const [name, input] of calls) {
    try {
      await worker.request(name, input)
    } catch (e) {
      const m = String(e?.message ?? e)
      if (/is not defined|is not a function|Cannot read properties of undefined/.test(m)) bad.push(`${name}: ${m}`)
    }
  }
  await new Promise((r) => setTimeout(r, 400))
  for (const l of worker.logs) if (/is not defined|is not a function|Cannot read properties/.test(l)) bad.push(`log: ${l}`)
  await worker.deactivate()
  if (bad.length) throw new Error(`Broken by the split:\n${bad.join('\n')}`)
})

test('release notes refuse a bad date, a reversed range and a range over a year', async () => {
  const host = mockHost({ storage: { [STORE_KEY]: normalizeState({ boards: [{ id: 'b', name: 'B' }] }) }, results: { 'workspace.list': { workspaces: [], truncated: false } } })
  const worker = await mountWorker(await import('../worker/main.mjs'), { host })
  const ask = (from, to) => worker.request('board.releaseNotes', { boardId: 'b', from, to })
  await assert.rejects(ask('18-12-2026', '2026-12-20'), { code: 'invalid_params', message: 'Dates look like 2026-12-18' })
  await assert.rejects(ask('2026-02-30', '2026-03-05'), { code: 'invalid_params', message: 'Dates look like 2026-12-18' })
  await assert.rejects(ask('2026-12-20', '2026-12-19'), { code: 'invalid_params', message: 'The first day must not be after the last day' })
  await assert.rejects(ask('2025-12-01', '2026-12-31'), { code: 'invalid_params', message: 'Pick at most 366 days' })
  assert.equal((await ask('2026-01-01', '2026-12-31')).text, 'Release notes: B, 2026-01-01 to 2026-12-31\n\nNothing finished in this period.')
  await worker.deactivate()
})

test('Rebase it refuses an unknown agent', async () => {
  const host = mockHost({ storage: { [STORE_KEY]: normalizeState({ boards: [{ id: 'b', name: 'B' }] }) }, results: { 'workspace.list': { workspaces: [row], truncated: false } } })
  const worker = await mountWorker(await import('../worker/main.mjs'), { host })
  await assert.rejects(worker.request('rebase.start', { workspaceId: 'w1', agent: 'nope' }), { code: 'invalid_params', message: 'Unknown agent' })
  await worker.deactivate()
})

test('feature.create makes one task per project in one feature, and refuses a single project', async () => {
  const projects = [{ id: 'p1', name: 'api', kind: 'git', hostId: 'local', path: '/a' }, { id: 'p2', name: 'web', kind: 'git', hostId: 'local', path: '/w' }]
  const host = mockHost({ storage: { [STORE_KEY]: normalizeState({ boards: [{ id: 'b', name: 'B' }] }) }, results: { 'workspace.list': { workspaces: [], truncated: false }, 'project.list': { projects, truncated: false } } })
  const worker = await mountWorker(await import('../worker/main.mjs'), { host })
  await assert.rejects(worker.request('feature.create', { boardId: 'b', name: 'Order', contract: '', projectIds: ['p1'] }), { code: 'invalid_params', message: 'A feature needs 2 to 8 projects' })
  await assert.rejects(worker.request('feature.create', { boardId: 'b', name: 'Order', contract: '', projectIds: ['p1', 'nope'] }), { code: 'invalid_params', message: 'Unknown project' })
  await assert.rejects(worker.request('feature.create', { boardId: 'b', name: ' ', contract: '', projectIds: ['p1', 'p2'] }), { code: 'invalid_params', message: 'A feature needs a name' })
  const { featureId } = await worker.request('feature.create', { boardId: 'b', name: 'Order', contract: 'POST /orders', projectIds: ['p1', 'p2'] })
  const snap = await worker.request('board.snapshot', {})
  assert.deepEqual(snap.tasks.map((t) => [t.title, t.projectId]), [['Order · api', 'p1'], ['Order · web', 'p2']])
  assert.equal(snap.features[0].id, featureId)
  assert.deepEqual(snap.features[0].members, snap.tasks.map((t) => t.id))
  assert.equal(snap.features[0].rollup.text, 'Order · dev 0/2 · prod 0/2')
  await worker.request('feature.update', { featureId, name: 'Orders', contract: 'v2' })
  await worker.request('feature.delete', { featureId })
  const after = await worker.request('board.snapshot', {})
  assert.equal(after.features.length, 0)
  assert.equal(after.tasks.length, 2)
  await worker.deactivate()
})

test('feature.start refuses an unknown agent before starting anything', async () => {
  const host = mockHost({ storage: { [STORE_KEY]: normalizeState({ boards: [{ id: 'b', name: 'B' }], features: [{ id: 'f', boardId: 'b', name: 'F', contract: '', members: ['x', 'y'], after: {}, createdAt: 1 }] }) }, results: { 'workspace.list': { workspaces: [], truncated: false }, 'project.list': { projects: [], truncated: false } } })
  const worker = await mountWorker(await import('../worker/main.mjs'), { host })
  await assert.rejects(worker.request('feature.start', { featureId: 'f', agent: 'nope' }), { code: 'invalid_params', message: 'Unknown agent' })
  await worker.deactivate()
})

const mergeAllWorker = async (feature, extra = {}) => {
  const host = mockHost({ storage: { [STORE_KEY]: normalizeState({ boards: [{ id: 'b', name: 'B' }], features: [{ id: 'f', boardId: 'b', name: 'F', contract: '', members: ['x', 'y'], createdAt: 1, ...feature }], ...extra }) }, results: { 'workspace.list': { workspaces: [], truncated: false }, 'project.list': { projects: [], truncated: false } } })
  return mountWorker(await import('../worker/main.mjs'), { host })
}

test('feature.mergeAll refuses an unknown method, an unknown feature and a circle', async () => {
  const worker = await mergeAllWorker({ after: { x: ['y'], y: ['x'] } })
  await assert.rejects(worker.request('feature.mergeAll', { featureId: 'f', method: 'nope' }), { code: 'invalid_params', message: 'Unknown merge method' })
  await assert.rejects(worker.request('feature.mergeAll', { featureId: 'none', method: 'squash' }), { code: 'conflict' })
  await assert.rejects(worker.request('feature.mergeAll', { featureId: 'f', method: 'squash' }), { code: 'invalid_params', message: 'These repos wait on each other in a circle' })
  await worker.deactivate()
})

test('feature.mergeAll passes a task member already in Done and stops at the next one not started', async () => {
  const worker = await mergeAllWorker({}, { tasks: [{ id: 'x', boardId: 'b', title: 'API', col: 'done' }, { id: 'y', boardId: 'b', title: 'Web' }] })
  const result = await worker.request('feature.mergeAll', { featureId: 'f', method: 'squash' })
  assert.deepEqual(result, { merged: [], stopped: { name: 'Web', reason: 'Not started yet' } })
  await worker.deactivate()
})

test('feature.mergeAll stops at a member that is still a task and merges nothing', async () => {
  const worker = await mergeAllWorker({}, { tasks: [{ id: 'x', boardId: 'b', title: 'API' }] })
  const result = await worker.request('feature.mergeAll', { featureId: 'f', method: 'squash' })
  assert.deepEqual(result, { merged: [], stopped: { name: 'API', reason: 'Not started yet' } })
  await worker.deactivate()
})
