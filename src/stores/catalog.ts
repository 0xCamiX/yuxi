// The turbine catalog, loaded once per page and shared by the steps that need
// it (3D view, proposal, report) and by the catalog screen.

import { create } from 'zustand'
import { call } from '@/lib/api'
import type { Catalog, CatalogChange } from '@/lib/types'

interface CatalogState {
  catalog: Catalog | null
  history: CatalogChange[]
  error: unknown
  /** Loads once; later calls reuse the cached copy. */
  load: () => Promise<void>
  /** Fetches again after a change. */
  reload: () => Promise<void>
}

let inFlight: Promise<void> | null = null

export const useCatalog = create<CatalogState>((set, get) => ({
  catalog: null,
  history: [],
  error: null,
  load: () => (get().catalog ? Promise.resolve() : get().reload()),
  reload: () => {
    inFlight ??= call('catalog_get')
      .then(({ catalog, history }) => set({ catalog, history, error: null }))
      .catch((error) => set({ error }))
      .finally(() => {
        inFlight = null
      })
    return inFlight
  },
}))
