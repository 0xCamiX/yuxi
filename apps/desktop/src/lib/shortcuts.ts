// Keyboard shortcuts. Screens register the shortcuts that apply while they are
// mounted; one global listener dispatches them, and the same registry feeds the
// command palette and the shortcut help dialog, so they never drift apart.
//
// Keys are named as in `lib/keys`, plus two-key sequences such as `g p`.

import { useEffect, useSyncExternalStore } from 'react'
import { combo, isTyping, overlayOpen } from '@yuxi/ui/lib/keys'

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

let registered: Shortcut[] = []
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Registers shortcuts and returns how to remove them. Later registrations win on conflicts. */
export function registerShortcuts(shortcuts: Shortcut[]): () => void {
  registered = [...registered, ...shortcuts]
  emit()
  return () => {
    registered = registered.filter((s) => !shortcuts.includes(s))
    emit()
  }
}

/** Registers shortcuts while the calling component is mounted. */
export function useShortcuts(shortcuts: Shortcut[], deps: unknown[] = []) {
  useEffect(() => {
    return registerShortcuts(shortcuts)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

/** Live list of active shortcuts, for the palette and the help dialog. */
export function useActiveShortcuts(): Shortcut[] {
  return useSyncExternalStore(subscribe, () => registered, () => registered)
}

/** While typing, these belong to the text field (native undo, select all, clipboard). */
const TEXT_EDITING = new Set(['mod+z', 'mod+shift+z', 'mod+y', 'mod+a', 'mod+c', 'mod+x', 'mod+v'])

/** Widgets that use the arrow keys themselves (tabs, sliders, radio groups, lists). */
function arrowDriven(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[role=tab], [role=slider], [role=radio], [role=option], [role=menuitem]') !== null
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
