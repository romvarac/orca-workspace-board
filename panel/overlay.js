// How every dialog and drawer closes, the same way everywhere: its ✕ button, Escape wherever the
// focus is, and a click on the dark area around it. Closing never saves.
const closers = new Map() // overlay element -> close()

/** Makes the overlay `overlayId` close with `close()` on Escape and on a click outside its box. */
export function closable(overlayId, close) {
  const overlay = document.getElementById(overlayId)
  closers.set(overlay, close)
  // The click must start on the dark area too: selecting text in a field and letting go outside
  // the box must not close it and lose what was typed.
  let downOnBackdrop = false
  overlay.addEventListener('pointerdown', (e) => { downOnBackdrop = e.target === overlay })
  overlay.addEventListener('click', (e) => {
    if (downOnBackdrop && e.target === overlay) close()
    downOnBackdrop = false
  })
}

// Escape closes only the topmost open overlay: Merge can open over a card's drawer, and one
// Escape should take you back to the drawer, not past it. Later overlays in the page sit on top.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  const top = [...document.querySelectorAll('.overlay:not([hidden])')].filter((o) => closers.has(o)).at(-1)
  if (!top) return
  e.preventDefault()
  closers.get(top)()
})
