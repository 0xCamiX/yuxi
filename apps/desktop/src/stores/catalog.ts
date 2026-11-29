// The catalog (turbines, bases, roof coatings), loaded once per page and shared by the steps that need
// it (3D view, proposal, report) and by the catalog screen.

import { create } from 'zustand'
import type { Catalog, CatalogChange } from '@yuxi/ui/lib/types'
import { call } from '@/lib/api'

interface CatalogState {
  catalog: Catalog | null
  history: CatalogChange[]
  /** Share of the sun each roof coating leaves the roof absorbing, by coating id (derived by the core from its field test). */
  coatingAbsorptance: Record<string, number>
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
  coatingAbsorptance: {},
  error: null,
  load: () => (get().catalog ? Promise.resolve() : get().reload()),
  reload: () => {
    inFlight ??= call('catalog_get')
      .then(({ catalog, history, coatingAbsorptance }) => set({ catalog, history, coatingAbsorptance, error: null }))
      .catch((error) => set({ error }))
      .finally(() => {
        inFlight = null
      })
    return inFlight
  },
}))
