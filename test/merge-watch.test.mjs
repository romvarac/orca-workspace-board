import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WATCH_MS, WATCH_POLL_MS, beginRevert, checksFromGithub, commitFromGitlab, nextWatch, revertPrompt, startWatch, watchDue } from '../worker/merge-watch.mjs'

const SHA = 'a'.repeat(40)
const AT = 1_000_000
const pr = { kind: 'PR', number: 12, state: 'OPEN' }
const watching = { number: 12, kind: 'PR', method: 'squash', sha: null, at: AT, checkedAt: AT, state: 'watching' }
const read = (head, parent) => ({ head, parent, sha: SHA })

test('a green merge commit ends the watch', () => {
  const next = nextWatch(watching, read('passing', 'failing'), AT + 60000)
  assert.equal(next.state, 'green')
  assert.equal(next.sha, SHA)
})

test('red after a green parent is red; red after a red parent is not ours', () => {
  assert.equal(nextWatch(watching, read('failing', 'passing'), AT + 60000).state, 'red')
  assert.equal(nextWatch(watching, read('failing', 'failing'), AT + 60000).state, 'red-before')
})

test('no result within the hour expires', () => {
  assert.equal(nextWatch(watching, read('running', 'passing'), AT + 10 * 60000).state, 'watching')
  assert.equal(nextWatch(watching, read('running', 'passing'), AT + WATCH_MS).state, 'expired')
  assert.equal(nextWatch(watching, read('none', 'passing'), AT + WATCH_MS).state, 'expired')
})

test('no merge commit to watch expires at once', () => {
  assert.equal(nextWatch(watching, { head: 'none', parent: 'none', sha: null }, AT + 60000).state, 'expired')
})

test('a failed read keeps the state and waits for the next poll', () => {
  const now = AT + WATCH_POLL_MS
  const next = nextWatch(watching, undefined, now)
  assert.equal(next.state, 'watching')
  assert.equal(next.checkedAt, now)
  assert.equal(watchDue(next, now + WATCH_POLL_MS - 1), false)
  assert.equal(watchDue(next, now + WATCH_POLL_MS), true)
  assert.equal(watchDue({ ...next, state: 'green' }, now + WATCH_POLL_MS), false)
})

test('a rebase merge is not watched', () => {
  const state = { mergeWatches: {} }
  startWatch(state, 'w', pr, 'rebase', AT)
  assert.deepEqual(state.mergeWatches, {})
  startWatch(state, 'w', pr, 'squash', AT)
  assert.deepEqual(state.mergeWatches.w, { number: 12, kind: 'PR', method: 'squash', sha: null, at: AT, checkedAt: AT, state: 'watching' })
})

test('the revert prompt names the commit and the request, and refuses anything else', () => {
  const text = revertPrompt(SHA, 12)
  assert.equal(text.includes(SHA), true)
  assert.equal(text.includes('"Revert #12"'), true)
  assert.throws(() => revertPrompt('abc', 12))
  assert.throws(() => revertPrompt(SHA, -1))
})

test('reads GitHub check runs and GitLab commits strictly', () => {
  assert.equal(checksFromGithub('[{"status":"completed","conclusion":"success"},{"status":"in_progress","conclusion":null}]'), 'running')
  assert.equal(checksFromGithub('[]'), 'none')
  assert.throws(() => checksFromGithub('{"message":"Not Found"}'))
  assert.deepEqual(commitFromGitlab(JSON.stringify({ last_pipeline: { status: 'failed' }, parent_ids: [SHA] })), { checks: 'failing', parent: SHA })
  assert.deepEqual(commitFromGitlab(JSON.stringify({ last_pipeline: null, parent_ids: [] })), { checks: 'none', parent: null })
  assert.throws(() => commitFromGitlab('[]'))
})

test('a watch whose reads keep failing still ends after the hour', () => {
  assert.equal(nextWatch(watching, undefined, AT + WATCH_MS - 1).state, 'watching')
  assert.equal(nextWatch(watching, undefined, AT + WATCH_MS).state, 'expired')
})

test('a red merge is reverted once, and then needs nothing more', () => {
  const state = { mergeWatches: { w: { ...watching, sha: SHA, state: 'red' } } }
  assert.deepEqual(beginRevert(state, 'w'), { number: 12, kind: 'PR', sha: SHA })
  assert.equal(state.mergeWatches.w.state, 'reverted')
  assert.throws(() => beginRevert(state, 'w'), { code: 'conflict' })
  assert.throws(() => beginRevert({ mergeWatches: { w: { ...watching, state: 'red-before', sha: SHA } } }, 'w'), { code: 'conflict' })
})

test('a run cancelled by a later merge is not a failure', () => {
  assert.equal(checksFromGithub('[{"status":"completed","conclusion":"cancelled"}]'), 'none')
  assert.equal(checksFromGithub('[{"status":"completed","conclusion":"cancelled"},{"status":"completed","conclusion":"success"}]'), 'passing')
  assert.equal(checksFromGithub('[{"status":"completed","conclusion":"failure"}]'), 'failing')
})
