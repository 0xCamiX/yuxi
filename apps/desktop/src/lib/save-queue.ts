// Debounced auto-save. A form edits a local draft that is sent to the core
// when the user stops typing, so every keystroke shows instantly and there is
// no save button to forget. Pending drafts register here so they can be
// flushed before navigating away (pages are separate documents) or on Ctrl+S.

import { useCallback, useEffect, useRef, useState } from 'react'

export type SaveState = 'saved' | 'pending' | 'saving'

type Flusher = () => Promise<void>
const flushers = new Set<Flusher>()
const listeners = new Set<() => void>()
let pending = 0

function notify() {
  for (const l of listeners) l()
}

/** Sends every pending draft now. Resolves when the core has them. */
export async function flushAll(): Promise<void> {
  await Promise.all([...flushers].map((f) => f()))
}

/** Subscribes to "is anything unsaved" changes; used by the status bar. */
export function subscribeSaveState(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const hasUnsaved = () => pending > 0

// Forms that are saved with an explicit button (organization settings, a
// catalog datasheet) register here while they have unsaved changes, so
// Ctrl/Cmd+S saves them too and leaving the page asks before discarding them.
const forms = new Map<symbol, () => Promise<unknown>>()

export const hasUnsavedForms = () => forms.size > 0

/** What the status bar shows: a draft on its way to the core, an edited form waiting for Save, or nothing pending. */
export function saveState(): 'saving' | 'unsaved' | 'saved' {
  return pending > 0 ? 'saving' : forms.size > 0 ? 'unsaved' : 'saved'
}

/** Registers `save` while `dirty`. `save` shows its own confirmation or validation error. */
export function useUnsavedChanges(dirty: boolean, save: () => Promise<unknown> | void) {
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    if (!dirty) return
    const key = Symbol('form')
    forms.set(key, async () => saveRef.current())
    notify()
    return () => {
      forms.delete(key)
      notify()
    }
  }, [dirty])
}

/** Ctrl/Cmd+S: sends pending drafts and saves edited forms. Resolves to how many forms it asked to save. */
export async function saveAll(): Promise<number> {
  await flushAll()
  const waiting = [...forms.values()]
  await Promise.all(waiting.map((save) => save()))
  return waiting.length
}

/**
 * Editable copy of `source`. `save` receives the latest value after `delay` ms
 * without changes. While there are unconfirmed changes, values arriving from
 * the core do not overwrite what the user is typing.
 */
export function useDraft<T>(source: T, save: (value: T) => Promise<unknown>, onError?: (e: unknown) => void, delay = 600) {
  const [value, setValue] = useState(source)
  const [state, setState] = useState<SaveState>('saved')
  const latest = useRef(source)
  const version = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const saveRef = useRef(save)
  saveRef.current = save
  const errorRef = useRef(onError)
  errorRef.current = onError

  useEffect(() => {
    if (version.current === 0) {
      latest.current = source
      setValue(source)
    }
  }, [source])

  const send = useCallback(async (v: T, number: number) => {
    setState('saving')
    try {
      await saveRef.current(v)
    } catch (e) {
      errorRef.current?.(e)
    }
    // If the user kept editing while saving, the next send is still pending.
    if (version.current === number) {
      version.current = 0
      pending = Math.max(0, pending - 1)
      setState('saved')
      notify()
    }
  }, [])

  const flush = useCallback(async () => {
    if (version.current === 0) return
    window.clearTimeout(timer.current)
    await send(latest.current, version.current)
  }, [send])

  const change = useCallback(
    (mutate: (draft: T) => void) => {
      const copy = structuredClone(latest.current)
      mutate(copy)
      latest.current = copy
      setValue(copy)
      if (version.current === 0) {
        pending += 1
        notify()
      }
      const number = ++version.current
      setState('pending')
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => send(copy, number), delay)
    },
    [send, delay],
  )

  /** Replaces the whole value (undo, restoring a version). */
  const replace = useCallback((v: T) => change((draft) => Object.assign(draft as object, structuredClone(v))), [change])

  useEffect(() => {
    flushers.add(flush)
    return () => {
      flushers.delete(flush)
      // Leaving the screen must not lose what was pending.
      if (version.current !== 0) {
        window.clearTimeout(timer.current)
        pending = Math.max(0, pending - 1)
        notify()
        saveRef.current(latest.current).catch(() => undefined)
      }
    }
  }, [flush])

  return { value, change, replace, flush, state }
}
