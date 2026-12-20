import { test } from 'node:test'
import assert from 'node:assert/strict'
import { doneColumn, normalizeState } from '../worker/board-state.mjs'
import { DEPLOY_RECENT_MS, DEPLOY_TTL_MS, deployDue, deployEligible, knownMergeSha, nextDeployEntry, deployFromGithub, deployFromGitlab, isSafeEnvironment } from '../worker/deploy-status.mjs'

const SHA = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)
const AT = '2026-12-20T10:00:00Z'

test('environment names with letters, digits, dot, dash and underscore are safe', () => {
  assert.equal(isSafeEnvironment('production'), true)
  assert.equal(isSafeEnvironment('prod-eu'), true)
})
test('environment names with a space or slash are refused', () => {
  assert.equal(isSafeEnvironment('a b'), false)
  assert.equal(isSafeEnvironment('x/y'), false)
  assert.equal(isSafeEnvironment(''), false)
})

test('a successful GitHub deployment status reads as deployed, with its time', () => {
  assert.deepEqual(deployFromGithub('{"state":"success","created_at":"2026-12-20T10:00:00Z"}'), { state: 'deployed', at: Date.parse(AT) })
})
test('failure and error GitHub statuses read as failed', () => {
  assert.equal(deployFromGithub('{"state":"failure","created_at":"2026-12-20T10:00:00Z"}').state, 'failed')
  assert.equal(deployFromGithub('{"state":"error","created_at":"2026-12-20T10:00:00Z"}').state, 'failed')
})
test('an in-progress GitHub status reads as pending', () => {
  assert.equal(deployFromGithub('{"state":"in_progress","created_at":"2026-12-20T10:00:00Z"}').state, 'pending')
})
test('a deployment with no status yet reads as pending without a time', () => {
  assert.deepEqual(deployFromGithub(''), { state: 'pending', at: null })
})
test('a GitHub reply that is not a status throws', () => {
  assert.throws(() => deployFromGithub('{"message":"Not Found"}'), /Unexpected/)
  assert.throws(() => deployFromGithub('nope'), /Unexpected/)
})

test('GitLab picks the deployment with the merge commit', () => {
  const list = JSON.stringify([
    { sha: OTHER, status: 'failed', updated_at: AT },
    { sha: SHA, status: 'success', updated_at: AT }
  ])
  assert.deepEqual(deployFromGitlab(list, SHA), { state: 'deployed', at: Date.parse(AT) })
})
test('GitLab failed and canceled read as failed, running as pending', () => {
  const one = (status) => deployFromGitlab(JSON.stringify([{ sha: SHA, status, updated_at: AT }]), SHA).state
  assert.equal(one('failed'), 'failed')
  assert.equal(one('canceled'), 'failed')
  assert.equal(one('running'), 'pending')
})
test('GitLab with deployments but none of the merge commit reads as none', () => {
  assert.deepEqual(deployFromGitlab(JSON.stringify([{ sha: OTHER, status: 'success', updated_at: AT }]), SHA), { state: 'none', at: null })
})
test('GitLab with no deployments at all is null', () => {
  assert.equal(deployFromGitlab('[]', SHA), null)
})
test('a GitLab reply that is not a list throws', () => {
  assert.throws(() => deployFromGitlab('{"message":"404"}', SHA), /Unexpected/)
})

const DAY = 86400000
const NOW = Date.parse('2026-12-20T12:00:00Z')
const MERGED = { id: 'w', kind: 'worktree', branch: 'feat/x', path: '/tmp/w', pr: { state: 'MERGED' } }
function doneState(placedAgo) {
  const state = normalizeState(null)
  const board = state.boards[0]
  board.place.w = doneColumn(board)
  board.placedAt.w = NOW - placedAgo
  return state
}
test('a merged card placed in Done recently and never read is due', () => {
  assert.equal(deployDue(doneState(DAY), MERGED, undefined, NOW), true)
})
test('a card that entered Done more than 14 days ago is not due', () => {
  assert.equal(deployDue(doneState(DEPLOY_RECENT_MS + 1), MERGED, undefined, NOW), false)
})
test('a card read less than 15 minutes ago is not due, one read longer ago is', () => {
  assert.equal(deployDue(doneState(DAY), MERGED, { at: NOW - DEPLOY_TTL_MS + 1000 }, NOW), false)
  assert.equal(deployDue(doneState(DAY), MERGED, { at: NOW - DEPLOY_TTL_MS - 1000 }, NOW), true)
})
test('a card whose request is not merged is not due', () => {
  assert.equal(deployDue(doneState(DAY), { ...MERGED, pr: { state: 'OPEN' } }, undefined, NOW), false)
})
test('a card outside Done is not due', () => {
  const state = doneState(DAY)
  state.boards[0].place.w = 'in-progress'
  assert.equal(deployDue(state, MERGED, undefined, NOW), false)
})
test('a card outside the 14 days, unmerged or outside Done is not eligible, so its line is dropped', () => {
  assert.equal(deployEligible(doneState(DAY), MERGED, NOW), true)
  assert.equal(deployEligible(doneState(DEPLOY_RECENT_MS + 1), MERGED, NOW), false)
  assert.equal(deployEligible(doneState(DAY), { ...MERGED, pr: { state: 'OPEN' } }, NOW), false)
})
test('a card read a minute ago is still eligible, only not due', () => {
  assert.equal(deployEligible(doneState(DAY), MERGED, NOW), true)
  assert.equal(deployDue(doneState(DAY), MERGED, { at: NOW - 60000 }, NOW), false)
})
test('a failed read keeps the old answer for the same environment and moves the time', () => {
  const prev = { deploy: { state: 'pending', at: 5, environment: 'production' }, environment: 'production', sha: SHA, number: 4, at: 1 }
  assert.deepEqual(nextDeployEntry(prev, undefined, 'production', 99), { deploy: prev.deploy, environment: 'production', sha: SHA, number: 4, at: 99 })
})
test('a failed read after the environment changed keeps no old answer', () => {
  const prev = { deploy: { state: 'deployed', at: 5, environment: 'staging' }, environment: 'staging', sha: SHA, number: 4, at: 1 }
  assert.deepEqual(nextDeployEntry(prev, undefined, 'production', 99), { deploy: null, environment: 'production', sha: SHA, number: 4, at: 99 })
})
test('a successful read stores the answer with its environment, merge commit and request', () => {
  assert.deepEqual(nextDeployEntry(null, { deploy: { state: 'none', at: null }, sha: SHA, number: 4 }, 'production', 7), { deploy: { state: 'none', at: null, environment: 'production' }, environment: 'production', sha: SHA, number: 4, at: 7 })
  assert.deepEqual(nextDeployEntry(null, { deploy: null, sha: SHA, number: 4 }, 'production', 7), { deploy: null, environment: 'production', sha: SHA, number: 4, at: 7 })
})
test('the merge commit is reused for the same request and read again for another', () => {
  const prev = { sha: SHA, number: 4 }
  assert.equal(knownMergeSha(prev, 4), SHA)
  assert.equal(knownMergeSha(prev, 5), null)
  assert.equal(knownMergeSha(undefined, 4), null)
  assert.equal(knownMergeSha({ sha: null, number: 4 }, 4), null)
})
test('an inactive GitHub deployment (replaced by a newer one) reads as deployed', () => {
  assert.equal(deployFromGithub('{"state":"inactive","created_at":"2026-12-20T10:00:00Z"}').state, 'deployed')
})
test('a skipped GitLab deployment reads as none, a blocked one as pending', () => {
  const one = (status) => deployFromGitlab(JSON.stringify([{ sha: SHA, status, updated_at: AT }]), SHA)
  assert.deepEqual(one('skipped'), { state: 'none', at: null })
  assert.equal(one('blocked').state, 'pending')
})
