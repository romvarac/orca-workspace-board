import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DONE_KEEP_MS, applyAgentStarts, applyMerged, applyAutoReview, archiveRemoved, belongsTo, columnFor, doneColumn, makeBoard, normalizeState, pruneDone, pruneGone, rememberWorkspaces, workspaceNameFor } from '../worker/board-state.mjs'
import { canCheck, summarizeChecks, toPr } from '../worker/pr-status.mjs'
import { pipelineChecks, toMr } from '../worker/mr-status.mjs'
import { hostFromRemote, providerForRemote } from '../worker/review-status.mjs'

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

test('a removed workspace leaves a Done record on each board that showed it', () => {
  const state = normalizeState({ boards: [
    { id: 'all', name: 'All', source: { kind: 'all' } },
    { id: 'rel', name: 'Releases', source: { kind: 'prefix', prefix: 'release/' } },
    { id: 'off', name: 'Off', source: { kind: 'all' }, autoDone: false }
  ] })
  rememberWorkspaces(state, [ws('a', 'done')], 1000)

  archiveRemoved(state, new Map([['a', 2000]]))
  assert.deepEqual(state.done.map((d) => [d.boardId, d.name, d.branch, d.removedAt]), [['all', 'a', 'feat/a', 2000]])

  archiveRemoved(state, new Map([['a', 3000]]))
  assert.equal(state.done.length, 1)
})

test('a removal Orca reports by its raw id still finds the workspace', () => {
  const state = normalizeState({ boards: [{ id: 'all', name: 'All', source: { kind: 'all' } }] })
  rememberWorkspaces(state, [{ ...ws('x', 'inactive'), id: 'identity:wt2:local:abc' }], 1)
  archiveRemoved(state, new Map([['abc', 5]]))
  assert.equal(state.done[0].workspaceId, 'identity:wt2:local:abc')
})

test('Done records expire after their keep time', () => {
  const state = normalizeState({ boards: [{ id: 'all', name: 'All', source: { kind: 'all' } }] })
  state.done.push({ id: 'old', boardId: 'all', name: 'old', removedAt: 0 }, { id: 'new', boardId: 'all', name: 'new', removedAt: DONE_KEEP_MS })
  pruneDone(state, DONE_KEEP_MS + 1)
  assert.deepEqual(state.done.map((d) => d.id), ['new'])
})

test('Done records go to Done, else the last column', () => {
  assert.equal(doneColumn(makeBoard({ name: 'B' })), 'done')
  assert.equal(doneColumn(makeBoard({ name: 'B', columns: [{ id: 'a', name: 'A' }, { id: 'z', name: 'Shipped' }] })), 'z')
})

test('moves a card to Done when its pull request merges, once per PR', () => {
  const state = normalizeState({ boards: [{ id: 'all', name: 'All', source: { kind: 'all' } }, { id: 'off', name: 'Off', source: { kind: 'all' }, autoMerged: false }] })
  const list = [ws('a', 'done')]
  applyMerged(state, list, new Map([['a', { number: 7, state: 'MERGED' }]]))
  assert.equal(state.boards[0].place.a, 'done')
  assert.equal(state.boards[1].place.a, undefined)

  state.boards[0].place.a = 'testing'
  applyMerged(state, list, new Map([['a', { number: 7, state: 'MERGED' }]]))
  assert.equal(state.boards[0].place.a, 'testing')

  applyMerged(state, list, new Map([['a', { number: 8, state: 'OPEN' }]]))
  assert.equal(state.boards[0].place.a, 'testing')
})

test('reads a PR from gh output', () => {
  const pr = toPr({ number: 12, state: 'OPEN', isDraft: false, reviewDecision: 'CHANGES_REQUESTED', url: 'https://github.com/o/r/pull/12', statusCheckRollup: [] })
  assert.deepEqual(pr, { kind: 'PR', number: 12, state: 'OPEN', label: 'Changes requested', url: 'https://github.com/o/r/pull/12', checks: 'none' })
  assert.equal(toPr({ number: 3, state: 'MERGED', isDraft: true }).label, 'Merged')
  assert.equal(toPr({ number: 4, state: 'OPEN', isDraft: true }).label, 'Draft')
  assert.equal(toPr({ number: 5, state: 'OPEN', url: 'javascript:alert(1)' }).url, null)
  assert.equal(toPr({}), null)
})

test('sums up CI checks', () => {
  assert.equal(summarizeChecks([]), 'none')
  assert.equal(summarizeChecks([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { state: 'SUCCESS' }]), 'passing')
  assert.equal(summarizeChecks([{ status: 'IN_PROGRESS', conclusion: '' }, { status: 'COMPLETED', conclusion: 'SUCCESS' }]), 'running')
  assert.equal(summarizeChecks([{ status: 'IN_PROGRESS' }, { status: 'COMPLETED', conclusion: 'FAILURE' }]), 'failing')
  assert.equal(summarizeChecks([{ state: 'PENDING' }]), 'running')
  assert.equal(summarizeChecks([{ state: 'ERROR' }]), 'failing')
})

test('checks only local worktrees with a branch', () => {
  assert.equal(canCheck({ kind: 'worktree', branch: 'main', hostId: 'local', path: '/r' }), true)
  assert.equal(canCheck({ kind: 'worktree', branch: 'main', hostId: null, path: '/r' }), true)
  assert.equal(canCheck({ kind: 'worktree', branch: 'main', hostId: 'ssh:box', path: '/r' }), false)
  assert.equal(canCheck({ kind: 'folder', branch: null, hostId: 'local', path: '/r' }), false)
  assert.equal(canCheck({ kind: 'worktree', branch: 'main', hostId: 'local', path: '//wsl.localhost/Ubuntu/r' }), false)
})

test('reads a GitLab merge request', () => {
  const open = toMr({ iid: 42, state: 'opened', draft: false, detailed_merge_status: 'not_approved', web_url: 'https://gitlab.example.com/g/r/-/merge_requests/42', head_pipeline: { status: 'failed' } })
  assert.deepEqual(open, { kind: 'MR', number: 42, state: 'OPEN', label: 'Approval required', url: 'https://gitlab.example.com/g/r/-/merge_requests/42', checks: 'failing' })
  assert.equal(toMr({ iid: 1, state: 'merged' }).state, 'MERGED')
  assert.equal(toMr({ iid: 2, state: 'closed' }).label, 'Closed')
  assert.equal(toMr({ iid: 3, state: 'opened', draft: true }).label, 'Draft')
  assert.equal(toMr({ iid: 4, state: 'opened', detailed_merge_status: 'mergeable' }).label, 'Ready to merge')
  assert.equal(toMr({ iid: 5, state: 'opened', detailed_merge_status: 'something_new' }).label, 'Open')
  assert.equal(toMr({ iid: 6, state: 'opened', web_url: 'http://insecure' }).url, null)
  assert.equal(toMr({ title: 'no iid' }), null)
})

test('sums up a GitLab pipeline', () => {
  assert.equal(pipelineChecks({ status: 'success' }), 'passing')
  assert.equal(pipelineChecks({ status: 'failed' }), 'failing')
  assert.equal(pipelineChecks({ status: 'running' }), 'running')
  assert.equal(pipelineChecks({ status: 'pending' }), 'running')
  assert.equal(pipelineChecks({ status: 'canceled' }), 'none')
  assert.equal(pipelineChecks(null), 'none')
})

test('sorts remotes into GitHub and other hosts', () => {
  assert.equal(providerForRemote('git@github.com:o/r.git'), 'github')
  assert.equal(providerForRemote('https://github.com/o/r.git\n'), 'github')
  assert.equal(providerForRemote('git@gitlab.com:g/r.git'), 'other')
  assert.equal(providerForRemote('https://notgithub.com/o/r.git'), 'other')
  assert.equal(providerForRemote(''), 'none')
})

test('reads the host from every remote form', () => {
  assert.equal(hostFromRemote('git@gitlab.mycompany.vn:team/r.git\n'), 'gitlab.mycompany.vn')
  assert.equal(hostFromRemote('ssh://git@GitLab.Example.com:2222/team/r.git'), 'gitlab.example.com')
  assert.equal(hostFromRemote('https://gitlab.com/g/r.git'), 'gitlab.com')
  assert.equal(hostFromRemote('/local/path/repo'), null)
  assert.equal(hostFromRemote(''), null)
})

import { DEFAULT_PROMPT_TEMPLATE, cleanChecklist, fillPrompt, readiness } from '../worker/task-details.mjs'

test('a task is ready once it has a description and acceptance criteria', () => {
  assert.deepEqual(readiness({ title: 'x' }), { ready: false, missing: ['description', 'acceptance criteria'] })
  assert.deepEqual(readiness({ description: 'Add login', criteria: '  ' }), { ready: false, missing: ['acceptance criteria'] })
  assert.deepEqual(readiness({ description: 'Add login', criteria: 'Tests pass' }), { ready: true, missing: [] })
})

test('fills the prompt template and drops empty sections with their heading', () => {
  const task = {
    title: 'Add login',
    description: 'Email and password.',
    criteria: 'Login works\nTests pass',
    checklist: [{ text: 'Write tests', done: true }, { text: 'Add form', done: false }]
  }
  assert.equal(fillPrompt(DEFAULT_PROMPT_TEMPLATE, task), [
    'Task: Add login',
    '',
    'Email and password.',
    '',
    'Done when:',
    'Login works\nTests pass',
    '',
    'Steps to follow:',
    '- [x] Write tests\n- [ ] Add form',
    '',
    'Work in this workspace, run the tests, then commit and open a pull request.'
  ].join('\n'))

  assert.equal(fillPrompt(DEFAULT_PROMPT_TEMPLATE, { title: 'Only a title' }),
    'Task: Only a title\n\nWork in this workspace, run the tests, then commit and open a pull request.')
  assert.equal(fillPrompt('Do {title} now {unknown}', { title: 'x' }), 'Do x now {unknown}')
  assert.equal(fillPrompt('', { title: 'x' }).startsWith('Task: x'), true)
})

test('cleans checklist items', () => {
  assert.deepEqual(cleanChecklist([{ text: '  a  ', done: true }, { text: '' }, { text: 'b', done: 'yes' }, null]),
    [{ text: 'a', done: true }, { text: 'b', done: false }])
  assert.equal(cleanChecklist(Array.from({ length: 50 }, (_, i) => ({ text: String(i) }))).length, 30)
})

import { diffAlerts, statusBarFor, workspaceToOpen } from '../worker/alerts.mjs'

const all = { needsYou: true, ci: true, review: true }
const wsPr = (id, state, pr) => ({ ...ws(id, state), pr })

test('alerts only on changes, never on first sight', () => {
  const first = diffAlerts({}, [ws('a', 'permission')], all)
  assert.deepEqual(first.alerts, [])

  const calm = diffAlerts({}, [wsPr('a', 'working', { kind: 'PR', number: 5, checks: 'running', label: 'Open', state: 'OPEN' })], all)
  const later = diffAlerts(calm.next, [wsPr('a', 'permission', { kind: 'PR', number: 5, checks: 'failing', label: 'Approved', state: 'OPEN' })], all)
  assert.deepEqual(later.alerts.map((x) => x.title), ['An agent needs you', 'CI failing', 'Approved'])
  assert.equal(later.alerts[1].body, 'a · PR #5')

  const again = diffAlerts(later.next, [wsPr('a', 'permission', { kind: 'PR', number: 5, checks: 'failing', label: 'Approved', state: 'OPEN' })], all)
  assert.deepEqual(again.alerts, [])
})

test('alerts respect the switches and name merge requests', () => {
  const before = diffAlerts({}, [wsPr('a', 'working', { kind: 'MR', number: 9, checks: 'none', label: 'Open', state: 'OPEN' })], all).next
  const merged = [wsPr('a', 'permission', { kind: 'MR', number: 9, checks: 'none', label: 'Merged', state: 'MERGED' })]
  assert.deepEqual(diffAlerts(before, merged, { needsYou: false, ci: true, review: true }).alerts, [{ title: 'Merged', body: 'a · MR !9' }])
  assert.deepEqual(diffAlerts(before, merged, { needsYou: false, ci: false, review: false }).alerts, [])
})

test('status bar counts what needs attention', () => {
  assert.deepEqual(statusBarFor([]), { text: 'All clear', tone: 'neutral', tooltip: 'Workspace Board: nothing needs you.' })
  assert.equal(statusBarFor([ws('a', 'working'), ws('b', 'working')]).text, '2 working')
  const busy = [ws('a', 'permission'), wsPr('b', 'done', { checks: 'failing' })]
  assert.equal(statusBarFor(busy).text, '1 needs you · 1 CI failing')
  assert.equal(statusBarFor(busy).tone, 'warning')
  assert.equal(workspaceToOpen(busy).id, 'a')
  assert.equal(workspaceToOpen([wsPr('b', 'done', { checks: 'failing' })]).id, 'b')
  assert.equal(workspaceToOpen([ws('c', 'idle')]), null)
})

import { buildFixPrompt, githubFeedback, gitlabFeedback } from '../worker/feedback.mjs'

test('collects GitHub review feedback and failing checks', () => {
  const fb = githubFeedback(
    {
      number: 7, url: 'https://github.com/o/r/pull/7',
      reviews: [{ state: 'CHANGES_REQUESTED', author: { login: 'ana' }, body: 'Please add tests.' }, { state: 'APPROVED', author: { login: 'bo' }, body: 'nice' }],
      statusCheckRollup: [{ name: 'unit', conclusion: 'FAILURE', detailsUrl: 'https://ci/1' }, { name: 'lint', conclusion: 'SUCCESS' }, { context: 'deploy', state: 'ERROR' }]
    },
    [{ user: { login: 'cy' }, path: 'src/a.js', line: 12, body: 'Off by one here.' }]
  )
  assert.deepEqual(fb.comments.map((c) => [c.author, c.path ?? '', c.body]), [['ana', '', 'Please add tests.'], ['cy', 'src/a.js', 'Off by one here.']])
  assert.deepEqual(fb.checks, [{ name: 'unit', url: 'https://ci/1' }, { name: 'deploy', url: '' }])
})

test('collects only unresolved GitLab notes and failed jobs', () => {
  const fb = gitlabFeedback(
    { iid: 3, web_url: 'https://gl/x/-/merge_requests/3' },
    [{ notes: [
      { body: 'Rename this', author: { username: 'dan' }, resolvable: true, resolved: false, position: { new_path: 'b.go', new_line: 4 } },
      { body: 'Done already', author: { username: 'dan' }, resolvable: true, resolved: true },
      { body: 'added 1 commit', system: true, resolvable: false },
      { body: 'Just chatting', author: { username: 'eve' }, resolvable: false }
    ] }],
    [{ stage: 'test', name: 'go-test', web_url: 'https://gl/jobs/9' }]
  )
  assert.deepEqual(fb.comments, [{ author: 'dan', path: 'b.go', line: 4, body: 'Rename this' }])
  assert.deepEqual(fb.checks, [{ name: 'test / go-test', url: 'https://gl/jobs/9' }])
})

test('builds a fix prompt that quotes and attributes each comment', () => {
  const prompt = buildFixPrompt({ kind: 'MR', number: 3, url: 'https://gl/m/3', comments: [{ author: 'dan', path: 'b.go', line: 4, body: 'Rename this\nand that' }], checks: [{ name: 'test / go-test', url: '' }] })
  assert.equal(prompt, [
    'Address the review feedback and failing checks on merge request !3 (https://gl/m/3).',
    '',
    'Review comments, quoted from the request (each line says who wrote it):',
    '- dan on b.go:4: Rename this\n  and that',
    '',
    'Failing checks:',
    '- test / go-test',
    '',
    'Make the changes, run the tests, then commit and push to this branch so the request updates.'
  ].join('\n'))
  assert.match(buildFixPrompt({ kind: 'PR', number: 1, url: '', comments: [], checks: [] }), /No open comments or failing checks/)
  assert.ok(buildFixPrompt({ kind: 'PR', number: 1, url: '', comments: [{ author: 'x', body: 'y'.repeat(5000) }], checks: [] }).length < 1000)
})
