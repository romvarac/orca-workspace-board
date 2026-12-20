import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeEligibility } from '../worker/merge-rules.mjs'

const pr = (label, checks = 'passing', state = 'OPEN') => ({ kind: 'PR', number: 7, state, label, checks })

test('merge eligibility lists every reason', () => {
  const draft = mergeEligibility(pr('Draft', 'failing'))
  assert.deepEqual(draft.reasons, ['It is still a draft', 'CI is failing'])
  assert.equal(draft.reason, 'It is still a draft')
  assert.deepEqual(mergeEligibility(pr('Open', 'running')).reasons, ['It is not approved yet (open)', 'CI is still running'])
  assert.deepEqual(mergeEligibility(pr('Closed', 'failing', 'CLOSED')).reasons, ['It is closed'])
  assert.deepEqual(mergeEligibility(null).reasons, ['No pull or merge request for this branch'])
})

test('an approved request with passing CI can merge', () => {
  assert.deepEqual(mergeEligibility(pr('Approved')), { ok: true, reason: '', reasons: [] })
})
