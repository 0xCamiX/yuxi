// Guards for single-key shortcuts. Whatever dispatches them already ignores keys
// typed into text fields; these cover the widgets that give a plain key its own
// meaning (a letter jumps to an item in an open list, arrows move between tabs
// or drag a slider, Space presses the focused button).
//
// The guards look at where the key was pressed, not at where the focus is: an
// action started from the command palette runs after its dialog closes, with
// no key press behind it, and must never be swallowed.

const TRANSIENT = '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], [cmdk-root]'
const ARROW_DRIVEN = `${TRANSIENT}, [role="tab"], [role="slider"], [role="radio"], [role="option"], [role="menuitem"]`
const ACTIVATED_BY_SPACE = `${ARROW_DRIVEN}, input, textarea, select, button, summary, a[href], [contenteditable]:not([contenteditable="false"]), [role="button"], [role="switch"], [role="checkbox"], [role="combobox"]`

/** Target of the key press being dispatched right now; undefined between key presses. */
let pressedOn: EventTarget | null | undefined

if (typeof window !== 'undefined') {
  // Capture phase: this runs before the key is dispatched as a shortcut.
  window.addEventListener(
    'keydown',
    (event) => {
      pressedOn = event.target
      window.setTimeout(() => {
        pressedOn = undefined
      }, 0)
    },
    true,
  )
}

function within(target: EventTarget | null | undefined, selector: string): boolean {
  return target instanceof Element && target.closest(selector) !== null
}

/** The key was pressed on a control that uses the arrow keys itself. */
export function pressedOnArrowControl(): boolean {
  return within(pressedOn, ARROW_DRIVEN)
}

/** The element would react to Space on its own. */
export function reactsToSpace(target: EventTarget | null): boolean {
  return within(target, ACTIVATED_BY_SPACE)
}

/** Wraps a shortcut handler so it ignores keys pressed inside an open menu, list or dialog. */
export function unlessInTransientUi(run: () => void): () => void {
  return () => {
    if (!within(pressedOn, TRANSIENT)) run()
  }
}
