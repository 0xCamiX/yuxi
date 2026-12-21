// Choices of the model forms, in the order they are offered. Labels come from
// the shared `enums` dictionary.

import { useCallback } from 'react'
import type { Option } from '@yuxi/ui/components/fields'
import { useT } from '@yuxi/ui/i18n'
import type { CeilingConnection, ColorTone, ExistingVentKind, RidgeAxis, RoofMaterial, RoofShape, WallMaterial } from '@yuxi/ui/lib/types'

export const ROOF_SHAPES: RoofShape[] = ['gable', 'mono_pitch', 'half_hip', 'hip', 'arched', 'flat']
export const RIDGE_AXES: RidgeAxis[] = ['length', 'width']
export const ROOF_MATERIALS: RoofMaterial[] = ['fiber_cement', 'metal', 'pvc', 'insulated_panel', 'polycarbonate', 'clay_tile', 'concrete_slab']
export const TONES: ColorTone[] = ['light', 'medium', 'dark']
export const WALL_MATERIALS: WallMaterial[] = ['masonry', 'concrete', 'metal_sheet', 'lightweight']
export const CEILING_CONNECTIONS: CeilingConnection[] = ['none', 'grilles', 'ducts']
export const VENT_KINDS: ExistingVentKind[] = ['wind_turbine', 'roof_opening', 'exhaust_fan', 'supply_fan']

/** Units the core has no user preference for; they read the same in every locale. */
export const UNIT = { power: 'kW', throat: 'cm', percent: '%', degrees: '°' } as const

/** `options('roofShape', ROOF_SHAPES)` -> select options labelled in the user's language. */
export function useEnumOptions() {
  const te = useT('enums')
  return useCallback(<T extends string>(prefix: string, values: readonly T[]): Option<T>[] => values.map((value) => ({ value, label: te.dyn(`${prefix}.${value}`) })), [te])
}
