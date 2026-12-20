// The panel's files run only inside Orca's page, so no other test loads them. Node's syntax check
// still catches what would stop the page from loading, such as a name declared twice. Each file
// is checked as a .mjs copy: for a .js file that uses import, `node --check` skips the check.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const panelFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? panelFiles(join(dir, e.name)) : e.name.endsWith('.js') ? [join(dir, e.name)] : [])

test('every panel file parses as a module', () => {
  const files = panelFiles(new URL('../panel', import.meta.url).pathname)
  assert.ok(files.length > 10)
  const dir = mkdtempSync(join(tmpdir(), 'board-syntax-'))
  const broken = []
  try {
    files.forEach((file, i) => {
      const copy = join(dir, `${i}.mjs`)
      copyFileSync(file, copy)
      try {
        execFileSync(process.execPath, ['--check', copy], { stdio: 'pipe' })
      } catch (error) {
        broken.push(`${file}: ${String(error.stderr).split('\n').find((l) => l.includes('Error')) ?? error.message}`)
      }
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  assert.deepEqual(broken, [])
})

test('no id appears twice in board.html', () => {
  const html = readFileSync(new URL('../panel/board.html', import.meta.url), 'utf8')
  const seen = new Set()
  const duplicates = new Set()
  for (const [, id] of html.matchAll(/\sid="([^"]+)"/g)) {
    if (seen.has(id)) duplicates.add(id)
    seen.add(id)
  }
  assert.deepEqual([...duplicates], [], `duplicate ids: ${[...duplicates].join(', ')}`)
})
