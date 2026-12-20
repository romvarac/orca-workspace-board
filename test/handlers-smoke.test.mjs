// Calls every panel request once against Orca's stand-in host. Refusals such as "not ready" are
// fine; a missing name or method (a slip when moving code between files) fails the test.
import assert from 'node:assert/strict'
import { mockHost, mountWorker, test } from 'orca/testing'
import { STORE_KEY, normalizeState } from '../worker/board-state.mjs'

const row = { id: 'w1', kind: 'worktree', name: 'w', project: 'p', projectId: 'p1', path: '/nope', branch: 'feat/x', hostId: 'local', status: { state: 'done', unread: false, terminalCount: 1, lastActivityAt: 1 } }

test('every panel request runs without a missing name or method', async () => {
  const host = mockHost({
    storage: { [STORE_KEY]: normalizeState({ boards: [{ id: 'b', name: 'B', reviewers: 'ana' }], tasks: [{ id: 't', boardId: 'b', title: 'T' }], done: [{ id: 'd', boardId: 'b', workspaceId: 'gone', name: 'g', removedAt: Date.now() }] }) },
    results: {
      'workspace.list': { workspaces: [row], truncated: false },
      'project.list': { projects: [{ id: 'p1', name: 'p', kind: 'git', hostId: 'local', path: '/x' }], truncated: false },
      'terminal.list': { terminals: [{ id: 'term1', title: 'shell' }], truncated: false },
      'terminal.read': { lines: ['hi'], truncated: false },
      'terminal.sendText': { accepted: true },
      'agents.list': { agents: [] },
      'workspace.open': { opened: true },
      'notifications.show': { delivered: true },
      'statusBar.update': { ok: true }
    }
  })
  const worker = await mountWorker(await import('../worker/main.mjs'), { host })
  const calls = [
    ['board.snapshot', {}],
    ['board.move', { boardId: 'b', cardId: 't', kind: 'task', col: 'testing' }],
    ['board.move', { boardId: 'b', cardId: 'w1', kind: 'ws', col: 'in-review' }],
    ['board.save', { board: { name: 'New' } }],
    ['board.pin', { boardId: 'b', workspaceId: 'w1', pinned: true }],
    ['task.add', { boardId: 'b', title: 'X' }],
    ['task.update', { taskId: 't', title: 'T2', labels: ['a'] }],
    ['done.delete', { doneId: 'd' }],
    ['done.restore', { record: { id: 'd', boardId: 'b', workspaceId: 'gone', name: 'g', removedAt: 1 } }],
    ['sessions.list', { workspaceId: 'w1' }],
    ['projects.list', {}],
    ['board.standup', { boardId: 'b', hours: 24 }],
    ['board.stats', { boardId: 'b' }],
    ['backup.info', {}],
    ['backup.days', {}],
    ['search.all', { query: 'login' }],
    ['task.split', { taskId: 't' }],
    ['card.note', { cardId: 't', text: 'n' }],
    ['card.due', { cardId: 't', due: '2026-12-24' }],
    ['card.noteDelete', { cardId: 't', noteId: 'none' }],
    ['template.delete', { templateId: 'none' }],
    ['card.activity', { cardId: 't' }],
    ['workspace.open', { workspaceId: 'w1' }],
    ['card.details', { workspaceId: 'w1' }],
    ['card.output', { workspaceId: 'w1', terminalId: 'term1' }],
    ['card.reply', { workspaceId: 'w1', terminalId: 'term1', text: 'ok' }],
    ['card.resume', { workspaceId: 'w1', sessionId: 's' }],
    ['fix.prepare', { workspaceId: 'w1' }],
    ['fix.start', { workspaceId: 'w1', agent: 'claude', prompt: 'p' }],
    ['rebase.start', { workspaceId: 'w1', agent: 'claude' }],
    ['review.merge', { workspaceId: 'w1', method: 'squash' }],
    ['task.start', { taskId: 't', boardId: 'b', projectId: 'p1', agent: 'claude', name: 'n' }],
    ['task.delete', { taskId: 't' }],
    ['task.restore', { task: { id: 't', boardId: 'b', title: 'T' } }],
    ['board.delete', { boardId: 'b' }]
  ]
  const bad = []
  for (const [name, input] of calls) {
    try {
      await worker.request(name, input)
    } catch (e) {
      const m = String(e?.message ?? e)
      if (/is not defined|is not a function|Cannot read properties of undefined/.test(m)) bad.push(`${name}: ${m}`)
    }
  }
  await new Promise((r) => setTimeout(r, 400))
  for (const l of worker.logs) if (/is not defined|is not a function|Cannot read properties/.test(l)) bad.push(`log: ${l}`)
  await worker.deactivate()
  if (bad.length) throw new Error(`Broken by the split:\n${bad.join('\n')}`)
})

test('Rebase it refuses an unknown agent', async () => {
  const host = mockHost({ storage: { [STORE_KEY]: normalizeState({ boards: [{ id: 'b', name: 'B' }] }) }, results: { 'workspace.list': { workspaces: [row], truncated: false } } })
  const worker = await mountWorker(await import('../worker/main.mjs'), { host })
  await assert.rejects(worker.request('rebase.start', { workspaceId: 'w1', agent: 'nope' }), { code: 'invalid_params', message: 'Unknown agent' })
  await worker.deactivate()
})
