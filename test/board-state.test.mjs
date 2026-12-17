import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyAgentStarts, applyAutoReview, belongsTo, columnFor, makeBoard, normalizeState, pruneGone, workspaceNameFor } from '../worker/board-state.mjs'

const ws = (id, state, lastActivityAt = 1000, extra = {}) => ({
  id, name: id, branch: `feat/${id}`, project: 'my-service', status: { state, unread: false, terminalCount: 1, lastActivityAt }, ...extra
})

test('moves a finished In progress card to In review once', () => {
  const state = { boards: [makeBoard({ name: 'B', source: { kind: 'all' } })], tasks: [] }
  const board = state.boards[0]
  board.place.a = 'in-progress'

  applyAutoReview(state, [ws('a', 'done', 500)])
  assert.equal(board.place.a, 'in-review')

  board.place.a = 'in-progress'
  applyAutoReview(state, [ws('a', 'done', 500)])
  assert.equal(board.place.a, 'in-progress')

  applyAutoReview(state, [ws('a', 'done', 900)])
  assert.equal(board.place.a, 'in-review')
})

test('leaves a finished card alone when it is not in In progress or auto-review is off', () => {
  const state = { boards: [makeBoard({ name: 'B', source: { kind: 'all' }, autoReview: false })], tasks: [] }
  state.boards[0].place.a = 'in-progress'
  applyAutoReview(state, [ws('a', 'done')])
  assert.equal(state.boards[0].place.a, 'in-progress')

  const on = { boards: [makeBoard({ name: 'B', source: { kind: 'all' } })], tasks: [] }
  on.boards[0].place.a = 'testing'
  applyAutoReview(on, [ws('a', 'done')])
  assert.equal(on.boards[0].place.a, 'testing')
})

test('places unplaced workspaces by agent status', () => {
  const board = makeBoard({ name: 'B', source: { kind: 'all' } })
  assert.equal(columnFor(board, ws('a', 'working')), 'in-progress')
  assert.equal(columnFor(board, ws('b', 'permission')), 'in-progress')
  assert.equal(columnFor(board, ws('c', 'inactive')), 'todo')
  board.place.c = 'gone-column'
  assert.equal(columnFor(board, ws('c', 'inactive')), 'todo')
})

test('prunes placements of removed workspaces only', () => {
  const state = { boards: [makeBoard({ name: 'B', source: { kind: 'manual' } })], tasks: [] }
  const b = state.boards[0]
  Object.assign(b.place, { a: 'todo', gone: 'done' })
  b.pinned = ['a', 'gone']
  pruneGone(state, [ws('a', 'inactive')])
  assert.deepEqual(b.place, { a: 'todo' })
  assert.deepEqual(b.pinned, ['a'])
})

test('repairs damaged storage into one default board', () => {
  assert.equal(normalizeState(null).boards[0].name, 'All workspaces')
  assert.equal(normalizeState({ boards: 'x' }).boards.length, 1)
  const kept = normalizeState({ boards: [{ id: 'b1', name: 'Mine', source: { kind: 'prefix', prefix: 'feat/' } }], tasks: [{ id: 't', boardId: 'nope', title: 'x' }] })
  assert.equal(kept.boards[0].id, 'b1')
  assert.equal(kept.tasks.length, 0)
})

test('moves a Todo card to In progress when its agent starts, once per run', () => {
  const state = { boards: [makeBoard({ name: 'B', source: { kind: 'all' } })], tasks: [] }
  const board = state.boards[0]
  board.place.a = 'todo'
  const list = [ws('a', 'working')]

  applyAgentStarts(state, list, new Map([['a', 100]]))
  assert.equal(board.place.a, 'in-progress')

  board.place.a = 'todo'
  applyAgentStarts(state, list, new Map([['a', 100]]))
  assert.equal(board.place.a, 'todo')

  applyAgentStarts(state, list, new Map([['a', 200]]))
  assert.equal(board.place.a, 'in-progress')
})

test('an agent start leaves cards past Todo, and boards with auto-start off, alone', () => {
  const state = { boards: [makeBoard({ name: 'B', source: { kind: 'all' } }), makeBoard({ name: 'Off', source: { kind: 'all' }, autoStart: false })], tasks: [] }
  state.boards[0].place.a = 'testing'
  state.boards[1].place.a = 'todo'
  applyAgentStarts(state, [ws('a', 'working')], new Map([['a', 1]]))
  assert.equal(state.boards[0].place.a, 'testing')
  assert.equal(state.boards[1].place.a, 'todo')
})

test('a pinned workspace shows on a board whatever its branch', () => {
  const board = makeBoard({ name: 'B', source: { kind: 'prefix', prefix: 'release/' } })
  assert.equal(belongsTo(board, ws('a', 'working')), false)
  board.pinned.push('a')
  assert.equal(belongsTo(board, ws('a', 'working')), true)
})

test('workspace names from task titles', () => {
  assert.equal(workspaceNameFor('Tạo đơn tăng cường: API v2!'), 'tao-don-tang-cuong-api-v2')
  assert.equal(workspaceNameFor('  '), 'task')
})
