// The Stats dialog: a board's throughput, cycle time, time per column, first-pass yield, Autopilot
// and tokens.
import { $, el, request, showError, ui } from '../ui.js'
import { closable } from '../overlay.js'
import { formatTokens } from '../../worker/usage.mjs'
import { formatDuration } from '../../worker/stats.mjs'

function figure(value, label) {
  const box = el('div', 'figure')
  box.append(el('strong', null, value), el('span', 'muted', label))
  return box
}

// One row per item: its name, a bar as wide as its share of the largest, and the value.
function bars(rows) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  const list = el('div', 'bars')
  for (const r of rows) {
    const row = el('div', 'bar-row')
    const track = el('div', 'bar-track')
    const fill = el('div', 'bar-fill')
    fill.style.width = `${(r.value / max) * 100}%`
    track.append(fill)
    row.append(el('span', 'bar-name', r.name), track, el('span', 'bar-value', r.label))
    list.append(row)
  }
  return list
}

function draw(s) {
  const body = $('stBody')
  body.textContent = ''
  const figures = el('div', 'figures')
  figures.append(
    figure(String(s.finishedThisWeek), 'finished this week'),
    figure(formatDuration(s.cycle.median), `median cycle time (${s.cycle.count} cards, 30 days)`),
    figure(s.tokens.total ? formatTokens(s.tokens.total) : '–', 'tokens on this board'),
    figure(s.tokens.perFinished ? formatTokens(s.tokens.perFinished) : '–', 'tokens per finished card')
  )
  body.append(figures)

  body.append(el('h3', null, 'Finished per week'))
  body.append(bars(s.weeks.map((w) => ({
    name: new Date(w.start).toLocaleDateString([], { month: 'short', day: 'numeric' }),
    value: w.count,
    label: String(w.count)
  }))))

  body.append(el('h3', null, 'Average time in each column'))
  body.append(bars(s.columns.map((c) => ({ name: c.name, value: c.average ?? 0, label: c.count ? formatDuration(c.average) : '–' }))))

  body.append(el('h3', null, 'First pass, last 30 days'))
  body.append(el('p', null, s.firstPass.finished
    ? `${s.firstPass.clean} of ${s.firstPass.finished} finished without a fix, yours or automatic.`
    : 'Nothing finished yet.'))

  body.append(el('p', null, s.touches.finished
    ? `Human touches: ${String(Math.round(s.touches.average * 10) / 10)} per finished card`
    : 'Human touches: nothing finished yet'))
  body.append(el('p', null, `Automatic actions, last 30 days: ${s.loop.actions}`))
  body.append(el('p', null, `Default branch red after a merge, last 30 days: ${s.merge.red} (reverted: ${s.merge.reverted})`))

  body.append(el('h3', null, 'Autopilot, last 30 days'))
  body.append(el('p', null, `${s.autopilot.starts} started, ${s.autopilot.finished} of those finished, ${s.autopilot.failures} could not start.`))
}

async function openStats() {
  const b = ui.board()
  if (!b) return
  $('stTitle').textContent = `Stats: ${b.name}`
  $('stBody').textContent = 'Loading…'
  $('statsDialog').hidden = false
  $('stClose').focus()
  try {
    draw(await request('board.stats', { boardId: b.id }))
  } catch (error) {
    $('stBody').textContent = ''
    showError(error)
  }
}

$('stats').onclick = () => { void openStats() }
$('stClose').onclick = () => { $('statsDialog').hidden = true }
closable('statsDialog', () => { $('statsDialog').hidden = true })
