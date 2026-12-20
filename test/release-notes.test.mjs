import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReleaseNotes } from '../worker/release-notes.mjs'

const board = { id: 'b', name: 'Shop', pinned: [], source: { kind: 'all' }, columns: [{ id: 'todo', name: 'To do' }, { id: 'done', name: 'Done' }] }
const at = (d, h = 12) => new Date(2026, 11, d, h).getTime()
const moved = (when, text = 'Moved to Done') => ({ at: when, kind: 'moved', col: 'done', board: 'b', text })
const FROM = new Date(2026, 11, 14).getTime()
const TO = new Date(2026, 11, 21).getTime()

test('lists finished cards by project with their request numbers', () => {
  const state = {
    tasks: [],
    done: [{ boardId: 'b', workspaceId: 'w4', name: 'Old cleanup', project: 'web', removedAt: at(20) }],
    activity: {
      w1: [moved(at(15), 'Moved to Done (PR #12 merged)')],
      w2: [moved(at(16))],
      w3: [moved(at(10))],
      w4: [moved(at(18), 'Moved to Done (MR !7 merged)')],
      w5: [moved(at(14, 0))]
    }
  }
  const workspaces = [
    { id: 'w1', name: 'Login fix', project: 'api', pr: null },
    { id: 'w2', name: 'Rate limit', project: 'api', pr: { kind: 'PR', number: 30 } },
    { id: 'w3', name: 'Too early', project: 'api', pr: null },
    { id: 'w5', name: 'Midnight', project: 'api', pr: null }
  ]
  const text = buildReleaseNotes(state, board, workspaces, FROM, TO)
  assert.equal(text, [
    'Release notes: Shop, 2026-12-14 to 2026-12-20',
    '',
    'api',
    '- Login fix (PR #12)',
    '- Midnight',
    '- Rate limit (PR #30)',
    '',
    'web',
    '- Old cleanup (MR !7)'
  ].join('\n'))
})

test('uses the last move to Done and ignores cards moved back out', () => {
  const state = {
    tasks: [{ id: 't1', boardId: 'b', title: 'Write docs' }],
    done: [],
    activity: { t1: [moved(at(2)), moved(at(16))], w9: [moved(at(15)), { at: at(17), kind: 'moved', col: 'todo', board: 'b', text: 'Moved to To do' }] }
  }
  const text = buildReleaseNotes(state, board, [{ id: 'w9', name: 'Back again', project: 'api' }], FROM, TO)
  assert.equal(text, 'Release notes: Shop, 2026-12-14 to 2026-12-20\n\nOther\n- Write docs')
})

test('says so when nothing finished', () => {
  const text = buildReleaseNotes({ tasks: [], done: [], activity: {} }, board, [], FROM, TO)
  assert.equal(text, 'Release notes: Shop, 2026-12-14 to 2026-12-20\n\nNothing finished in this period.')
})
