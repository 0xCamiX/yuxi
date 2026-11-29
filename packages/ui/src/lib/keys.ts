// Keys: how a key press is named, how that name is shown, and when a plain key
// belongs to something else on the page. The desktop app's shortcut registry is
// built on this; so are the keys of a viewport on a page that has no registry.
//
// Key syntax: `mod+k` (Cmd on macOS, Ctrl elsewhere), `shift+/`, `alt+1`,
// `delete`, `arrowleft`.

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** The name of a key press: `mod+shift+z`, `f`, `space`. */
export function combo(e: KeyboardEvent): string {
  const parts: string[] = []
  if (isMac ? e.metaKey : e.ctrlKey) parts.push('mod')
  if (e.altKey) parts.push('alt')
  let key = e.key.toLowerCase()
  if (key === ' ') key = 'space'
  // `?` already implies shift; letters and named keys keep it explicit.
  if (e.shiftKey && (key.length > 1 || /[a-z0-9]/.test(key))) parts.push('shift')
  parts.push(key)
  return parts.join('+')
}

export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el) return false
  // A field inside an overlay that is animating out keeps the focus for a moment; it is no longer being typed in.
  if (el.closest?.('[data-state=closed]')) return false
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
}

/** A dialog, menu or list is open: its own keys (typeahead, Escape, arrows) must win over single-key shortcuts. */
export function overlayOpen(): boolean {
  // One that is animating out (inside `data-state="closed"`) no longer counts: keys pressed right after Escape must work.
  for (const el of document.querySelectorAll('[role=dialog], [role=alertdialog], [role=menu], [role=listbox]')) if (!el.closest('[data-state=closed]')) return true
  return false
}

const KEY_LABELS: Record<string, string> = {
  mod: isMac ? '⌘' : 'Ctrl', shift: isMac ? '⇧' : 'Shift', alt: isMac ? '⌥' : 'Alt', enter: '↵', escape: 'Esc', delete: 'Del', backspace: '⌫',
  arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', space: 'Space', ',': ',',
}

/** `mod+shift+z` -> [['⌘', '⇧', 'Z']]; `g p` -> [['G'], ['P']]. */
export function formatKeys(keys: string): string[][] {
  return keys.split(' ').map((chord) => chord.split('+').map((k) => KEY_LABELS[k] ?? k.toUpperCase()))
}
