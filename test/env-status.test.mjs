import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GITHUB_COMMIT_CAP, GITLAB_COMMIT_CAP, isCutShort, isSafeBranch, nextDev, parseShas, resolveDevBranch, toCheck, unknownDev } from '../worker/env-status.mjs'

const check = (over) => ({ pushed: true, hasOwnCommits: true, onDev: true, newCommits: 0, ...over })

test('auto finds the one branch ending in dev', () => {
  assert.deepEqual(resolveDevBranch('auto', ['master', 'shop-dev', 'feat/x'], 'feat/x'), { branch: 'shop-dev', problem: '', candidates: ['shop-dev'] })
})
test('auto refuses to guess between two dev branches', () => {
  const r = resolveDevBranch('auto', ['shop-dev', 'shopdev'], 'feat/x')
  assert.equal(r.branch, null); assert.equal(r.problem, 'several'); assert.deepEqual(r.candidates, ['shop-dev', 'shopdev'])
})
test('auto ignores the workspace branch and branches with a slash', () => {
  assert.equal(resolveDevBranch('auto', ['shop-dev', 'feat/add-dev', 'add-dev'], 'add-dev').branch, 'shop-dev')
})
test('auto with no dev branch says none', () => {
  assert.equal(resolveDevBranch('auto', ['master'], 'feat/x').problem, 'none')
})
test('an exact setting is used as given', () => {
  assert.equal(resolveDevBranch('staging-dev', [], 'feat/x').branch, 'staging-dev')
})
test('branch names with spaces, query characters or .. are refused', () => {
  assert.equal(isSafeBranch('shop-dev'), true)
  assert.equal(isSafeBranch('a b'), false)
  assert.equal(isSafeBranch('x&y'), false)
  assert.equal(isSafeBranch('a..b'), false)
})
test('a new branch with no commits of its own is not on dev', () => {
  assert.equal(nextDev(null, 'shop-dev', check({ hasOwnCommits: false }), 100).state, 'off')
})
test('an unpushed branch says so', () => {
  assert.equal(nextDev(null, 'shop-dev', check({ pushed: false }), 100).state, 'unpushed')
})
test('on dev keeps the time it was first seen while it stays on dev', () => {
  const on = nextDev(null, 'shop-dev', check(), 100)
  assert.equal(on.state, 'on'); assert.equal(on.since, 100)
  assert.equal(nextDev(on, 'shop-dev', check(), 200).since, 100)
})
test('new commits after dev show as stale, and a second merge to dev is a new arrival', () => {
  const on = nextDev(null, 'shop-dev', check(), 100)
  const stale = nextDev(on, 'shop-dev', check({ onDev: false, newCommits: 2 }), 200)
  assert.equal(stale.state, 'stale'); assert.equal(stale.newCommits, 2)
  const again = nextDev(stale, 'shop-dev', check(), 300)
  assert.equal(again.state, 'on'); assert.equal(again.since, 300)
})
test('a branch never on dev is off', () => {
  assert.equal(nextDev(null, 'shop-dev', check({ onDev: false, newCommits: 5 }), 100).state, 'off')
})
test('a state that does not change keeps its since, so a repeated read is not a change', () => {
  for (const [state, given] of [['off', check({ hasOwnCommits: false })], ['unpushed', check({ pushed: false })]]) {
    const first = nextDev(null, 'shop-dev', given, 100)
    const second = nextDev(first, 'shop-dev', given, 200)
    assert.equal(JSON.stringify(second), JSON.stringify(first))
    assert.deepEqual(second, { branch: 'shop-dev', newCommits: null, since: 100, problem: '', candidates: [], state })
  }
})
test('an unknown dev branch keeps its since while it stays unknown', () => {
  const resolved = { branch: null, problem: 'several', candidates: ['a-dev', 'b-dev'] }
  const first = unknownDev(null, resolved, 100)
  const second = unknownDev(first, resolved, 200)
  assert.equal(JSON.stringify(second), JSON.stringify(first))
  assert.deepEqual(second, { branch: null, state: 'unknown', newCommits: null, since: 100, problem: 'several', candidates: ['a-dev', 'b-dev'] })
})
test('a change of state starts a new since', () => {
  const off = nextDev(null, 'shop-dev', check({ hasOwnCommits: false }), 100)
  assert.equal(nextDev(off, 'shop-dev', check({ pushed: false }), 200).since, 200)
  assert.equal(nextDev(off, 'other-dev', check({ hasOwnCommits: false }), 200).since, 200)
})
const A = 'a'.repeat(40), B = 'b'.repeat(40), M = 'c'.repeat(40)
test('SHAs are read from gh --jq output', () => {
  assert.deepEqual(parseShas(`${A}\n${B}\n`), [A, B])
  assert.deepEqual(parseShas(''), [])
  assert.throws(() => parseShas('{"message":"Not Found"}'))
})
test('own commits all in dev is on dev', () => {
  assert.deepEqual(toCheck([A, B], []), { pushed: true, hasOwnCommits: true, onDev: true, newCommits: 0 })
})
test('syncing master into the feature after dev keeps it on dev', () => {
  // M is the merge commit from master: dev lacks it, but it is not an own commit.
  assert.equal(toCheck([A, B], [M]).onDev, true)
})
test('an own commit dev lacks counts as new', () => {
  const c = toCheck([A, B], [B, M])
  assert.equal(c.onDev, false); assert.equal(c.newCommits, 1)
})
test('no own commits is not on dev', () => {
  assert.equal(toCheck([], [M]).hasOwnCommits, false)
})
test('a commit list that reaches its cap may be cut short, one below is complete', () => {
  assert.equal(isCutShort(GITHUB_COMMIT_CAP, GITHUB_COMMIT_CAP), true)
  assert.equal(isCutShort(GITHUB_COMMIT_CAP - 1, GITHUB_COMMIT_CAP), false)
  assert.equal(isCutShort(100, GITLAB_COMMIT_CAP), true)
  assert.equal(isCutShort(99, GITLAB_COMMIT_CAP), false)
})
