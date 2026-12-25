// What a proposal does with the powered fans already on site: it leaves them
// as they are, stops them or turns them around to blow air in. The rules are
// the core's (`InstalledFanChange::applies_to`).

import { fanWall } from './geometry'
import type { BuildingModel, ExistingVentilation, InstalledFanChange, InstalledFanUnits, InstalledFanUse } from './types'

/** Moved by a motor: the ones a proposal can change. */
export const isPowered = (v: ExistingVentilation) => v.kind === 'exhaust_fan' || v.kind === 'supply_fan'

/** One that takes air out through a wall can be turned around; one on the roof would bring in the air the roof heats. */
export const canBlowIn = (v: ExistingVentilation) => v.kind === 'exhaust_fan' && !v.onRoof

/** How `changes` leave a fan; null when it keeps working as it does today. */
export function installedFanUse(v: ExistingVentilation, changes: InstalledFanChange[] | undefined): InstalledFanUse | null {
  const wanted = changes?.find((c) => c.id === v.id)?.useAs ?? null
  if (wanted === 'blows_in') return canBlowIn(v) ? wanted : null
  return wanted && isPowered(v) ? wanted : null
}

/** The fans of the model that `changes` do something to, each with how it is left. */
export function changedFans(model: BuildingModel, changes: InstalledFanChange[] | undefined): [ExistingVentilation, InstalledFanUse][] {
  return model.existingVentilation.flatMap((v) => {
    const use = installedFanUse(v, changes)
    return use && v.quantity > 0 ? [[v, use] as [ExistingVentilation, InstalledFanUse]] : []
  })
}

/** Units stopped and units turned around. */
export function installedFanUnits(model: BuildingModel, changes: InstalledFanChange[] | undefined): InstalledFanUnits {
  const units = { suspended: 0, reversed: 0 }
  for (const [v, use] of changedFans(model, changes)) units[use === 'suspended' ? 'suspended' : 'reversed'] += v.quantity
  return units
}

/** Where a fan is, for a sentence: its wall, the roof, or nowhere anybody said. */
export const fanPlace = (v: ExistingVentilation): { wall: string } | 'roof' | null => (v.onRoof && v.kind === 'exhaust_fan' ? 'roof' : fanWall(v) ? { wall: fanWall(v)! } : null)
