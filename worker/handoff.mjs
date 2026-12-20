// The agent's handoff: a short section the agent writes at the end of its pull or merge request
// description, saying whether it is confident in what it built. Pure and import-free, because the
// panel imports modules that import it. The text is the request's own, so it is only shown and
// parsed, never put into a prompt or the card's history.

const REASON_MAX = 300
const ASSUMPTIONS_MAX = 8
const ASSUMPTION_MAX = 200
const HEADING = /^(#{1,6})\s+agent handoff\s*$/i

/** What every prompt asks of the agent. One line: Ask for PR types it into a terminal. */
export const HANDOFF_REQUEST = 'End the pull request description with a section "## Agent handoff" holding: "Confident: yes" or "Confident: no", then "Reason: <one line>" when no, then "Assumptions:" and one "- " line per assumption you made.'

/**
 * The handoff in a request description, or null when it has none. `confident` is true only for
 * "yes" and false only for "no"; anything else is null ("did not say").
 */
export function parseHandoff(text) {
  if (typeof text !== 'string') return null
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const start = lines.findIndex((line) => HEADING.test(line.trim()))
  if (start < 0) return null
  const level = HEADING.exec(lines[start].trim())[1].length
  const handoff = { confident: null, reason: '', assumptions: [] }
  let inAssumptions = false
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim()
    const heading = /^(#{1,6})\s/.exec(line)
    if (heading && heading[1].length <= level) break
    const field = /^(confident|reason|assumptions)\s*:\s*(.*)$/i.exec(line)
    if (field) {
      const [, name, value] = field
      inAssumptions = name.toLowerCase() === 'assumptions'
      if (name.toLowerCase() === 'confident') {
        const answer = value.trim().toLowerCase()
        handoff.confident = answer === 'yes' ? true : answer === 'no' ? false : null
      }
      if (name.toLowerCase() === 'reason') handoff.reason = value.trim().slice(0, REASON_MAX)
      continue
    }
    const item = /^[-*]\s+(.*)$/.exec(line)
    if (inAssumptions && item && handoff.assumptions.length < ASSUMPTIONS_MAX) {
      handoff.assumptions.push(item[1].trim().slice(0, ASSUMPTION_MAX))
    }
  }
  return handoff
}
