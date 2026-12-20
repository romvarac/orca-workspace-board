import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readyCheck } from '../worker/ready-check.mjs'

const steps = (n) => Array.from({ length: n }, (_, i) => ({ text: `step ${i}`, done: false }))

test('an empty task needs a description and criteria', () => {
  const result = readyCheck({ title: 'Login', description: '', criteria: '', checklist: [] })
  assert.equal(result.ok, false)
  assert.deepEqual(result.notes.map((n) => n.key), ['description', 'criteria'])
  assert.equal(result.notes[0].text, 'Add a description: what should change and why.')
})

test('a clear, checkable, small task is ok', () => {
  const result = readyCheck({
    title: 'Reject bad passwords',
    description: 'The login endpoint accepts any password; it must check it against the stored hash.',
    criteria: 'Login returns 401 for a bad password',
    checklist: steps(3)
  })
  assert.deepEqual(result, { ok: true, notes: [] })
})

test('flags the first vague word, searching title, description, then criteria', () => {
  const result = readyCheck({
    title: 'Improve the login page',
    description: 'The login page is slow and hard to use for new people.',
    criteria: 'It should be better',
    checklist: []
  })
  const vague = result.notes.find((n) => n.key === 'vague')
  assert.equal(vague.text, 'Say what exactly: "improve".')
})

test('flags criteria without a checkable cue', () => {
  const result = readyCheck({
    title: 'Login',
    description: 'The login endpoint accepts any password; it must check it.',
    criteria: 'Nice and tidy',
    checklist: []
  })
  assert.deepEqual(result.notes.map((n) => n.key), ['testable'])
  assert.equal(result.notes[0].text, 'Make the criteria checkable (each one something you can see or run).')
})

test('flags a task with more than 8 open steps', () => {
  const result = readyCheck({
    title: 'Login',
    description: 'The login endpoint accepts any password; it must check it.',
    criteria: 'Login returns 401',
    checklist: [...steps(9), { text: 'done one', done: true }]
  })
  assert.deepEqual(result.notes, [{ key: 'size', text: 'This looks big: 9 open steps. Consider Split.' }])
})

test('flags a description longer than 2500 characters as big', () => {
  const result = readyCheck({ title: 'Login', description: 'a'.repeat(2501), criteria: 'Login returns 401', checklist: [] })
  assert.deepEqual(result.notes.map((n) => n.key), ['size'])
})
