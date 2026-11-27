// Shell state shared across the header, sidebar, palette and dialogs.

import { useEffect } from 'react'
import { create } from 'zustand'
import type { ProjectSummary } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'

export interface Crumb {
  label: string
  href?: string
}

interface ShellUi {
  palette: boolean
  shortcuts: boolean
  preferences: boolean
  crumbs: Crumb[]
  /** Most recently edited projects, for the sidebar and the palette. */
  recent: ProjectSummary[]
  set: (patch: Partial<Pick<ShellUi, 'palette' | 'shortcuts' | 'preferences' | 'crumbs'>>) => void
  loadRecent: () => Promise<void>
}

export const useShellUi = create<ShellUi>((set) => ({
  palette: false,
  shortcuts: false,
  preferences: false,
  crumbs: [],
  recent: [],
  set: (patch) => set(patch),
  loadRecent: async () => {
    try {
      const projects = await call('projects_list')
      set({ recent: [...projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6) })
    } catch {
      // The sidebar simply shows no recent projects.
    }
  },
}))

/**
 * Sets the breadcrumb in the header and the window title. The last crumb is
 * the current page. `Page` calls this; screens with a custom layout (the
 * project workspace) call it directly.
 */
export function useChrome(crumbs: Crumb[]) {
  const key = crumbs.map((c) => `${c.label}|${c.href ?? ''}`).join('>')
  useEffect(() => {
    useShellUi.getState().set({ crumbs })
    const last = crumbs[crumbs.length - 1]
    if (last) document.title = `${last.label} · Yuxi`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}
