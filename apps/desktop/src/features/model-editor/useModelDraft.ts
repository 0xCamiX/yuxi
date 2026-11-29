// The model being edited: a local draft that auto-saves as a new version,
// validates itself against the core while the user types, and keeps an
// undo/redo history of its own (versions are for days, undo is for seconds).

import { useCallback, useEffect, useRef, useState } from 'react'
import type { BuildingModel, Finding } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'
import { notify } from '@/lib/notify'
import { useDraft } from '@/lib/save-queue'
import { useProject } from '@/stores/project'

/** Geometry the core derives from the draft. */
export interface DerivedGeometry {
  volumeM3: number
  roofAreaM2: number
  pitchDeg: number
  maxHeightM: number
}

export type EditModel = (mutate: (model: BuildingModel) => void, options?: { atomic?: boolean }) => void

const HISTORY_LIMIT = 80
/** Edits closer together than this (typing, dragging a slider, repeated nudges) are one undo step. */
const COALESCE_MS = 900
const VALIDATE_DELAY_MS = 250

export function useModelDraft(projectId: string, source: BuildingModel, savedFindings: Finding[]) {
  const refresh = useProject((s) => s.refresh)
  const [findings, setFindings] = useState(savedFindings)
  const [geometry, setGeometry] = useState<DerivedGeometry | null>(null)
  const [steps, setSteps] = useState({ undo: 0, redo: 0 })
  const history = useRef<{ past: BuildingModel[]; future: BuildingModel[]; last: number }>({ past: [], future: [], last: 0 })
  const nextNote = useRef<string | undefined>(undefined)
  const latest = useRef(source)

  const { value: model, change, state: saveState, flush } = useDraft<BuildingModel>(
    source,
    async (draft) => {
      const note = nextNote.current
      nextNote.current = undefined
      const saved = await call('model_save', note ? { projectId, model: draft, note } : { projectId, model: draft })
      // Findings of an older draft must not replace those of what is on screen.
      if (draft === latest.current) setFindings(saved.findings)
      await refresh()
    },
    (error) => notify.error(error),
  )
  latest.current = model

  // Live validation and derived geometry of the unsaved draft.
  useEffect(() => {
    let current = true
    const timer = window.setTimeout(() => {
      call('model_validate', { model })
        .then(({ findings, ...derived }) => {
          if (!current) return
          setFindings(findings)
          setGeometry(derived)
        })
        .catch(() => undefined) // The last known findings stay; saving reports its own errors.
    }, VALIDATE_DELAY_MS)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [model])

  const syncSteps = () => setSteps({ undo: history.current.past.length, redo: history.current.future.length })

  /** Applies an edit and remembers the previous state. `atomic` edits (add, delete, restore) are always their own undo step. */
  const edit = useCallback<EditModel>(
    (mutate, options) => {
      const h = history.current
      const now = Date.now()
      const record = options?.atomic || now - h.last > COALESCE_MS
      h.last = options?.atomic ? 0 : now
      h.future = []
      change((draft) => {
        if (record) {
          h.past.push(structuredClone(draft))
          if (h.past.length > HISTORY_LIMIT) h.past.shift()
        }
        mutate(draft)
      })
      syncSteps()
    },
    [change],
  )

  const travel = useCallback(
    (from: BuildingModel[], to: BuildingModel[]) => {
      const target = from.pop()
      if (!target) return
      history.current.last = 0
      change((draft) => {
        to.push(structuredClone(draft))
        Object.assign(draft, target)
      })
      syncSteps()
    },
    [change],
  )
  const undo = useCallback(() => travel(history.current.past, history.current.future), [travel])
  const redo = useCallback(() => travel(history.current.future, history.current.past), [travel])

  /** Replaces the whole model (restoring a version); it is saved as a new version with `note`. */
  const replaceWith = useCallback(
    (next: BuildingModel, note?: string) => {
      nextNote.current = note
      edit((draft) => Object.assign(draft, structuredClone(next)), { atomic: true })
    },
    [edit],
  )

  return { model, edit, undo, redo, canUndo: steps.undo > 0, canRedo: steps.redo > 0, replaceWith, findings, geometry, saveState, flush }
}
