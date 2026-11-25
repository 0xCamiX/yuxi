// Keyboard shortcuts. Screens register the shortcuts that apply while they are
// mounted; one global listener dispatches them, and the same registry feeds the
// command palette and the shortcut help dialog, so they never drift apart.
//
// Key syntax: `mod+k` (Cmd on macOS, Ctrl elsewhere), `shift+/`, `alt+1`,
// `delete`, `arrowleft`, and two-key sequences such as `g p`.

import { useEffect, useSyncExternalStore } from 'react'

export type ShortcutGroup = 'general' | 'navigation' | 'project' | 'viewer' | 'editor'

export interface Shortcut {
  id: string
  /** Empty for an action that is only offered in the command palette. */
  keys: string
  group: ShortcutGroup
  /** Already translated. */
  label: string
  run: () => void
  /** Fire even while typing in a field (always true for `mod+` combos). */
  inInputs?: boolean
  /** Listed in the palette as an action. Defaults to true. */
  palette?: boolean
  /** The key is handled elsewhere (a library's own listener); listed for help and the palette only. */
  passive?: boolean
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

let registered: Shortcut[] = []
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Registers shortcuts while the calling component is mounted. Later registrations win on conflicts. */
export function useShortcuts(shortcuts: Shortcut[], deps: unknown[] = []) {
  useEffect(() => {
    registered = [...registered, ...shortcuts]
    emit()
    return () => {
      registered = registered.filter((s) => !shortcuts.includes(s))
      emit()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

/** Live list of active shortcuts, for the palette and the help dialog. */
export function useActiveShortcuts(): Shortcut[] {
  return useSyncExternalStore(subscribe, () => registered, () => registered)
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el) return false
  // A field inside an overlay that is animating out keeps the focus for a moment; it is no longer being typed in.
  if (el.closest?.('[data-state=closed]')) return false
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
}

/** A dialog, menu or list is open: its own keys (typeahead, Escape, arrows) must win over single-key shortcuts. */
function overlayOpen(): boolean {
  // One that is animating out (inside `data-state="closed"`) no longer counts: keys pressed right after Escape must work.
  for (const el of document.querySelectorAll('[role=dialog], [role=alertdialog], [role=menu], [role=listbox]')) if (!el.closest('[data-state=closed]')) return true
  return false
}

/** While typing, these belong to the text field (native undo, select all, clipboard). */
const TEXT_EDITING = new Set(['mod+z', 'mod+shift+z', 'mod+y', 'mod+a', 'mod+c', 'mod+x', 'mod+v'])

/** Widgets that use the arrow keys themselves (tabs, sliders, radio groups, lists). */
function arrowDriven(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[role=tab], [role=slider], [role=radio], [role=option], [role=menuitem]') !== null
}

function combo(e: KeyboardEvent): string {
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

let prefix: { key: string; at: number } | null = null

function onKeyDown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing) return
  const pressed = combo(e)
  const typing = isTyping(e.target)
  const overlay = overlayOpen()
  const arrows = pressed.includes('arrow') && arrowDriven(e.target)
  const now = Date.now()
  const sequence = prefix && now - prefix.at < 1200 ? `${prefix.key} ${pressed}` : null
  // A pending sequence (`g` then `c`) is tried before the single key, so a screen's own `c` cannot
  // steal it. Within each pass the last registered wins, so a screen can override a global shortcut.
  for (const wanted of sequence !== null ? [sequence, pressed] : [pressed]) {
    for (let i = registered.length - 1; i >= 0; i--) {
      const s = registered[i]
      if (s.passive || s.keys !== wanted) continue
      if ((typing || overlay) && !s.inInputs && !s.keys.startsWith('mod+')) continue
      if (typing && !s.inInputs && TEXT_EDITING.has(s.keys)) continue
      if (arrows && !s.inInputs) continue
      e.preventDefault()
      prefix = null
      s.run()
      return
    }
  }
  // Remember a possible first key of a sequence (`g` then `p`).
  prefix = !typing && !overlay && pressed.length === 1 && registered.some((s) => s.keys.startsWith(`${pressed} `)) ? { key: pressed, at: now } : null
}

if (typeof window !== 'undefined') window.addEventListener('keydown', onKeyDown)

const KEY_LABELS: Record<string, string> = {
  mod: isMac ? '⌘' : 'Ctrl', shift: isMac ? '⇧' : 'Shift', alt: isMac ? '⌥' : 'Alt', enter: '↵', escape: 'Esc', delete: 'Del', backspace: '⌫',
  arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', space: 'Space', ',': ',',
}

/** `mod+shift+z` -> [['⌘', '⇧', 'Z']]; `g p` -> [['G'], ['P']]. */
export function formatKeys(keys: string): string[][] {
  return keys.split(' ').map((chord) => chord.split('+').map((k) => KEY_LABELS[k] ?? k.toUpperCase()))
}
