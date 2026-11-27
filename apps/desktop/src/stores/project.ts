// The open project. The core is the source of truth: after every change the
// bundle it returns replaces the cached one.

import { create } from 'zustand'
import type { CommandName, Commands } from '@yuxi/ui/lib/commands'
import type { Project, ProjectBundle } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'

// Operations that bring back the bundle run in a queue, so the last one adopted
// is always the newest the core read, even when the user makes several changes
// in a row.
let queue: Promise<unknown> = Promise.resolve()
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task)
  queue = result.catch(() => undefined)
  return result
}

/** Commands whose result is the project bundle. */
type BundleCommand = { [K in CommandName]: Commands[K]['result'] extends ProjectBundle ? K : never }[CommandName]

interface ProjectState {
  bundle: ProjectBundle | null
  status: 'idle' | 'loading' | 'ready' | 'error'
  error: unknown
  open: (id: string) => Promise<void>
  refresh: () => Promise<void>
  saveProject: (project: Project) => Promise<void>
  /** Runs a core command that returns the bundle and adopts it. */
  run: <K extends BundleCommand>(cmd: K, args: Commands[K]['args']) => Promise<void>
  setBundle: (bundle: ProjectBundle) => void
}

export const useProject = create<ProjectState>((set, get) => ({
  bundle: null,
  status: 'idle',
  error: null,
  open: (id) =>
    enqueue(async () => {
      set({ status: 'loading' })
      try {
        set({ bundle: await call('project_get', { id }), status: 'ready', error: null })
      } catch (error) {
        set({ status: 'error', error })
      }
    }),
  refresh: () =>
    enqueue(async () => {
      const id = get().bundle?.project.id
      if (id) set({ bundle: await call('project_get', { id }) })
    }),
  saveProject: (project) => enqueue(async () => set({ bundle: await call('project_save', { project }) })),
  run: (cmd, args) =>
    enqueue(async () => {
      const bundle = (await (call as (c: string, a: unknown) => Promise<unknown>)(cmd, args)) as ProjectBundle
      set({ bundle })
    }),
  setBundle: (bundle) => set({ bundle }),
}))

/** The open bundle; screens under the workspace can rely on it being loaded. */
export function useBundle(): ProjectBundle {
  const bundle = useProject((s) => s.bundle)
  if (!bundle) throw new Error('No project is open')
  return bundle
}
