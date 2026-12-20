// The Ready check: quick, rule-based advice on a task's details (what is unclear, untestable,
// vague or too big). Not an agent, and it never blocks Start. Pure, so the panel imports it too.

const DESCRIPTION_MIN = 40
const DESCRIPTION_BIG = 2500
const OPEN_STEPS_BIG = 8
const CHECKABLE_CUE = /\d|\b(should|must|returns|shows|fails|passes|when|given|then)\b/i
const VAGUE_WORDS = ['etc', 'somehow', 'maybe', 'improve', 'better', 'clean up', 'various', 'stuff', 'tbd', '?']

function findVague(text) {
  const lower = text.toLowerCase()
  return VAGUE_WORDS.find((word) =>
    word === '?' ? lower.includes('?') : new RegExp(`\\b${word}\\b`).test(lower))
}

/** Advice for `task` ({ title, description, criteria, checklist }): `{ ok, notes: [{ key, text }] }`. */
export function readyCheck(task) {
  const title = task?.title ?? ''
  const description = task?.description ?? ''
  const criteria = task?.criteria ?? ''
  const openSteps = (task?.checklist ?? []).filter((step) => !step.done).length
  const notes = []

  if (description.trim().length < DESCRIPTION_MIN) {
    notes.push({ key: 'description', text: 'Add a description: what should change and why.' })
  }
  if (!criteria.trim()) {
    notes.push({ key: 'criteria', text: 'Add acceptance criteria: how you will know it is done.' })
  } else if (!criteria.split('\n').some((line) => CHECKABLE_CUE.test(line))) {
    notes.push({ key: 'testable', text: 'Make the criteria checkable (each one something you can see or run).' })
  }
  for (const text of [title, description, criteria]) {
    const word = findVague(text)
    if (!word) continue
    notes.push({ key: 'vague', text: `Say what exactly: "${word}".` })
    break
  }
  if (openSteps > OPEN_STEPS_BIG || description.length > DESCRIPTION_BIG) {
    notes.push({ key: 'size', text: `This looks big: ${openSteps} open steps. Consider Split.` })
  }
  return { ok: notes.length === 0, notes }
}
