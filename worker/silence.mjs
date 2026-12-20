// An agent that shows Working but prints nothing for a while is probably stuck. Pure, so tests
// cover it; ./handlers/silence.mjs reads the terminals.
export const SILENT_MS = 20 * 60 * 1000
export const SILENCE_CHECK_MS = 5 * 60 * 1000

/** FNV-1a over the joined lines: a cheap stable fingerprint of what the terminal shows. */
export function hashLines(lines) {
  let h = 0x811c9dc5
  for (const ch of lines.join('\n')) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0
  return h.toString(16)
}

/** The same output keeps `since`; new output starts the clock again. */
export function nextSilence(prev, hash, now) {
  return prev && prev.hash === hash ? prev : { hash, since: now }
}
