import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanFeatures, featurePrompt, featureOf, handOverFeature, mergeOrder, planFeatureTasks, planMerge, rollup } from '../worker/features.mjs'
import { HANDOFF_REQUEST } from '../worker/handoff.mjs'
import { makeBoard, normalizeState, pruneGone } from '../worker/board-state.mjs'

const feature = (members, extra = {}) => ({ id: 'f1', boardId: 'b1', name: 'Order tracking', contract: '', members, createdAt: 1, ...extra })
const stateWith = (features, extra = {}) => {
  const board = makeBoard({ name: 'B', source: { kind: 'all' } })
  board.id = 'b1'
  return { boards: [board], tasks: [], done: [], lastSeen: {}, devStatus: {}, features, ...extra }
}
const ws = (id, extra = {}) => ({ id, name: id, branch: `feat/${id}`, project: 'p', pr: null, dev: null, ...extra })

test('cleanFeatures drops a feature whose board is gone', () => {
  const out = cleanFeatures([feature(['a', 'b']), feature(['c', 'd'], { id: 'f2', boardId: 'gone' })], new Set(['b1']))
  assert.deepEqual(out.map((f) => f.id), ['f1'])
})

test('cleanFeatures keeps a card only in its first feature', () => {
  const out = cleanFeatures([feature(['a', 'b']), feature(['b', 'c', 'd'], { id: 'f2' })], new Set(['b1']))
  assert.deepEqual(out.map((f) => f.members), [['a', 'b'], ['c', 'd']])
})

test('cleanFeatures keeps a one-member feature, drops an empty one and caps the contract', () => {
  const out = cleanFeatures([feature(['a', 'a']), feature([], { id: 'f0' }), feature(['x', 'y'], { id: 'f2', contract: 'c'.repeat(5000) })], new Set(['b1']))
  assert.deepEqual(out.map((f) => f.members), [['a'], ['x', 'y']])
  assert.equal(out[1].contract.length, 4000)
})

test('cleanFeatures keeps only member ids in after, without self or repeats', () => {
  const out = cleanFeatures([feature(['a', 'b'], { after: { a: ['b', 'b', 'a', 'zzz'], q: ['a'] } })], new Set(['b1']))
  assert.deepEqual(out[0].after, { a: ['b'] })
})

test('normalizeState keeps features of known boards', () => {
  const board = makeBoard({ name: 'B', source: { kind: 'all' } })
  const state = normalizeState({ boards: [board], features: [feature(['a', 'b'], { boardId: board.id })] })
  assert.equal(state.features.length, 1)
  assert.deepEqual(normalizeState({ boards: [board] }).features, [])
})

test('featureOf finds the feature holding a card', () => {
  const state = stateWith([feature(['a', 'b'])])
  assert.equal(featureOf(state, 'b').id, 'f1')
  assert.equal(featureOf(state, 'zzz'), null)
})

test('handOverFeature replaces the task id with the workspace id', () => {
  const state = stateWith([feature(['t1', 'b'])])
  handOverFeature(state, 't1', 'w1')
  assert.deepEqual(state.features[0].members, ['w1', 'b'])
})

test('rollup counts dev, prod and failing CI', () => {
  const state = stateWith([feature(['a', 'b', 'c'])])
  const workspaces = [
    ws('a', { dev: { state: 'on' } }),
    ws('b', { pr: { state: 'MERGED' } }),
    ws('c', { pr: { state: 'OPEN', checks: 'failing' } })
  ]
  assert.deepEqual(rollup(state, state.features[0], workspaces), {
    n: 3, dev: 1, prod: 1, ci: 1, done: false, text: 'Order tracking · dev 1/3 · prod 1/3 · 1 CI failing'
  })
})

test('rollup is done with no CI part when every member is merged', () => {
  const state = stateWith([feature(['a', 'b'])])
  const workspaces = [ws('a', { pr: { state: 'MERGED' } }), ws('b', { pr: { state: 'MERGED' } })]
  const out = rollup(state, state.features[0], workspaces)
  assert.equal(out.done, true)
  assert.equal(out.text, 'Order tracking · dev 0/2 · prod 2/2')
})

test('rollup counts a task in the Done column as prod', () => {
  const state = stateWith([feature(['a', 't1'])], { tasks: [{ id: 't1', boardId: 'b1', col: 'done' }] })
  const out = rollup(state, state.features[0], [ws('a', { pr: { state: 'MERGED' } })])
  assert.equal(out.done, true)
  assert.equal(out.text, 'Order tracking · dev 0/2 · prod 2/2')
})

test('rollup counts a card in the Done column as prod', () => {
  const state = stateWith([feature(['a', 'b'])])
  state.boards[0].place.a = 'done'
  const out = rollup(state, state.features[0], [ws('a'), ws('b')])
  assert.equal(out.prod, 1)
  assert.equal(out.done, false)
})

test('pruneGone removes a member whose workspace is gone but keeps a task member', () => {
  const state = stateWith([feature(['gone', 'live', 't1'])], { tasks: [{ id: 't1', boardId: 'b1' }] })
  state.boards[0].pinned = []
  const changed = pruneGone(state, [ws('live')])
  assert.equal(changed, true)
  assert.deepEqual(state.features[0].members, ['live', 't1'])
})

const taskOf = (id, blockedBy) => ({ id, boardId: 'b1', blockedBy })

test('mergeOrder puts a blocked member after its blocker', () => {
  const state = stateWith([feature(['a', 'b', 'c'])], { tasks: [taskOf('a', ['c']), taskOf('b', []), taskOf('c', [])] })
  assert.deepEqual(mergeOrder(state, state.features[0]), { order: ['b', 'c', 'a'] })
})

test('mergeOrder keeps the member order when nothing blocks', () => {
  const state = stateWith([feature(['a', 'b', 'c'])])
  assert.deepEqual(mergeOrder(state, state.features[0]), { order: ['a', 'b', 'c'] })
})

test('mergeOrder reports a cycle', () => {
  const state = stateWith([feature(['a', 'b'])], { tasks: [taskOf('a', ['b']), taskOf('b', ['a'])] })
  assert.deepEqual(mergeOrder(state, state.features[0]), { cycle: true })
})

test('handOverFeature keeps the started task\'s blockers in after, so the order survives the start', () => {
  const state = stateWith([feature(['a', 'b', 'c'])], { tasks: [taskOf('b', []), taskOf('c', [])] })
  handOverFeature(state, 'a', 'wa', ['c', 'outside'])
  assert.deepEqual(state.features[0].after, { wa: ['c'] })
  assert.deepEqual(mergeOrder(state, state.features[0]), { order: ['b', 'c', 'wa'] })
})

test('a blocker that starts later is still recognised in the other member\'s after', () => {
  const state = stateWith([feature(['a', 'b'])], { tasks: [taskOf('b', [])] })
  handOverFeature(state, 'a', 'wa', ['b'])
  handOverFeature(state, 'b', 'wb')
  assert.deepEqual(state.features[0].after, { wa: ['wb'] })
  assert.deepEqual(mergeOrder(state, state.features[0]), { order: ['wb', 'wa'] })
})

test('mergeOrder reports a cycle across a task and a workspace', () => {
  const state = stateWith([feature(['a', 'b'])], { tasks: [taskOf('b', ['wa'])] })
  handOverFeature(state, 'a', 'wa', ['b'])
  assert.deepEqual(mergeOrder(state, state.features[0]), { cycle: true })
})

test('planFeatureTasks gives one task per project, titled with the feature and project names', () => {
  const plan = planFeatureTasks('Order tracking', [{ id: 'p1', name: 'api' }, { id: 'p2', name: 'web' }])
  assert.deepEqual(plan, [{ title: 'Order tracking · api', projectId: 'p1' }, { title: 'Order tracking · web', projectId: 'p2' }])
})

test('normalizeState keeps a task projectId and drops a bad one', () => {
  const raw = { boards: [{ id: 'b', name: 'B' }], tasks: [{ id: 'a', boardId: 'b', title: 'A', projectId: 'p1' }, { id: 'c', boardId: 'b', title: 'C', projectId: 5 }, { id: 'd', boardId: 'b', title: 'D', projectId: '' }, { id: 'e', boardId: 'b', title: 'E', projectId: 'x'.repeat(201) }] }
  const tasks = normalizeState(raw).tasks
  assert.equal(tasks[0].projectId, 'p1')
  assert.deepEqual(tasks.slice(1).map((t) => 'projectId' in t), [false, false, false])
})

test('featurePrompt appends the contract and lists each sibling with its branch when known', () => {
  const out = featurePrompt('Do the work', feature(['a', 'b'], { contract: 'POST /orders returns 201' }), [{ project: 'web', branch: 'feat/web' }, { project: 'api', branch: null }])
  assert.equal(out, 'Do the work\n\n## Shared contract (all repos in this feature)\nPOST /orders returns 201\n\n## Sibling repos\n- web (branch feat/web)\n- api\n\n' + HANDOFF_REQUEST)
})

test('featurePrompt leaves out the contract section when the contract is empty', () => {
  const out = featurePrompt('Do the work', feature(['a', 'b']), [{ project: 'web', branch: null }])
  assert.equal(out, 'Do the work\n\n## Sibling repos\n- web\n\n' + HANDOFF_REQUEST)
})

const openPr = (extra = {}) => ({ state: 'OPEN', label: 'Approved', checks: 'passing', number: 1, ...extra })
const mergedPr = () => ({ state: 'MERGED', label: 'Merged', checks: 'passing', number: 2 })

test('planMerge skips merged members and returns the next eligible one', () => {
  const prs = new Map([['a', mergedPr()], ['b', openPr()], ['c', openPr()]])
  assert.deepEqual(planMerge(['a', 'b', 'c'], prs), { next: 'b', refused: null, done: ['a'] })
})

test('planMerge refuses the first unmerged member with the reason mergeEligibility gives', () => {
  const prs = new Map([['a', mergedPr()], ['b', openPr({ label: 'Review requested' })]])
  assert.deepEqual(planMerge(['a', 'b'], prs), { next: null, refused: { id: 'b', reason: 'It is not approved yet (review requested)' }, done: ['a'] })
})

test('planMerge refuses a member without a request', () => {
  assert.deepEqual(planMerge(['a'], new Map()), { next: null, refused: { id: 'a', reason: 'No pull or merge request for this branch' }, done: [] })
})

test('planMerge has nothing left when every member is merged', () => {
  const prs = new Map([['a', mergedPr()], ['b', mergedPr()]])
  assert.deepEqual(planMerge(['a', 'b'], prs), { next: null, refused: null, done: ['a', 'b'] })
})
