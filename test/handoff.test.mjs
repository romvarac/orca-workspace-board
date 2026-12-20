import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HANDOFF_REQUEST, parseHandoff } from '../worker/handoff.mjs'

test('parses a confident handoff', () => {
  const body = 'Fixes login.\n\n## Agent handoff\nConfident: yes\nAssumptions:\n- the API is v2\n- no migration'
  assert.deepEqual(parseHandoff(body), { confident: true, reason: '', assumptions: ['the API is v2', 'no migration'] })
})

test('a no keeps its reason', () => {
  const handoff = parseHandoff('## Agent handoff\nConfident: no\nReason: tests for Safari not run')
  assert.equal(handoff.confident, false)
  assert.equal(handoff.reason, 'tests for Safari not run')
})

test('anything but yes or no is unknown', () => {
  assert.equal(parseHandoff('## Agent handoff\nConfident: maybe').confident, null)
  assert.equal(parseHandoff('### agent HANDOFF\nAssumptions:\n- x').confident, null)
})

test('no heading means no handoff', () => {
  assert.equal(parseHandoff('Confident: yes'), null)
  assert.equal(parseHandoff(null), null)
  assert.equal(parseHandoff(undefined), null)
})

test('the section ends at the next heading', () => {
  const handoff = parseHandoff('## Agent handoff\nConfident: YES\nAssumptions:\n* one\n## Testing\n- ran it\nConfident: no')
  assert.deepEqual(handoff, { confident: true, reason: '', assumptions: ['one'] })
})

test('long text is capped', () => {
  const many = Array.from({ length: 20 }, (_, i) => `- a${i}`).join('\n')
  const handoff = parseHandoff(`## Agent handoff\nConfident: no\nReason: ${'r'.repeat(1000)}\nAssumptions:\n${many}\n- ${'x'.repeat(500)}`)
  assert.equal(handoff.reason.length, 300)
  assert.equal(handoff.assumptions.length, 8)
})

test('the request to the agent is one line naming the section', () => {
  assert.equal(HANDOFF_REQUEST.includes('\n'), false)
  assert.equal(HANDOFF_REQUEST.includes('## Agent handoff'), true)
})
