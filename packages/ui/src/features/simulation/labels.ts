// Names the UI composes from core data: scenarios without a user-given name
// and the elements air flows through.

import { useCallback } from 'react'
import { useT } from '@yuxi/ui/i18n'
import type { PathResult, Scenario } from '@yuxi/ui/lib/types'

/** The user's name for the scenario, or the label of its kind for generated ones. */
export function useScenarioName(): (scenario: Pick<Scenario, 'name' | 'kind'>) => string {
  const te = useT('enums')
  return useCallback((scenario) => scenario.name.trim() || te.dyn(`scenario.${scenario.kind}`), [te])
}

/** "V1 · Window, Wall A", "6 × Yuxi 24", "I1 · Wall B", "Ceiling grilles". */
export function usePathLabel(): (path: PathResult) => string {
  const t = useT('simulation')
  const te = useT('enums')
  return useCallback(
    (path) => {
      switch (path.kind) {
        case 'opening':
        case 'proposed_louver': {
          const detail = [path.openingKind && te.dyn(`openingKind.${path.openingKind}`), path.wall && te.dyn(`wall.${path.wall}`)].filter(Boolean).join(', ')
          return detail ? t('pathOpening', { id: path.id, detail }) : path.id
        }
        case 'turbine':
          return t('pathUnits', { count: path.quantity ?? 1, name: path.name ?? path.id })
        case 'existing': {
          const name = path.name?.trim() || (path.existingKind ? te.dyn(`existingVent.${path.existingKind}`) : path.id)
          return path.quantity !== null && path.quantity > 1 ? t('pathUnits', { count: path.quantity, name }) : name
        }
        case 'ceiling':
          return te.dyn('pathKind.ceiling')
        case 'supply_fan':
          return path.wall ? t('pathOpening', { id: path.id, detail: te.dyn(`wall.${path.wall}`) }) : path.id
      }
    },
    [t, te],
  )
}
