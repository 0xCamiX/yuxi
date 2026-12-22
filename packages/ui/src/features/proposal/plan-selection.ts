// Several turbines picked on the roof plan and moved as one.

import type { Proposal } from '@yuxi/ui/lib/types'

export type PlanPoint = [number, number]

/** One turbine of a proposal: its group and its place in it. */
export interface PlanUnit { group: number; index: number }

/** Where a turbine goes (metres). */
export interface PlanMove extends PlanUnit { position: PlanPoint }

/** A picked turbine with the place it had: found elsewhere (laid out again, another proposal open), it is no longer picked. */
export interface PickedUnit extends PlanUnit { at: PlanPoint }

export const sameUnit = (a: PlanUnit, b: PlanUnit) => a.group === b.group && a.index === b.index

export const hasUnit = (units: PlanUnit[], unit: PlanUnit) => units.some((u) => sameUnit(u, unit))

export const unitsOf = (proposal: Proposal): PickedUnit[] => proposal.groups.flatMap((g, group) => g.positions.map((at, index) => ({ group, index, at })))

export const stillPicked = (picked: PickedUnit[], proposal: Proposal): PickedUnit[] =>
  picked.filter((u) => {
    const now = proposal.groups[u.group]?.positions[u.index]
    return now !== undefined && now[0] === u.at[0] && now[1] === u.at[1]
  })

/** The units whose centre is in the box drawn between two opposite corners. */
export const unitsInBox = (units: PickedUnit[], a: PlanPoint, b: PlanPoint): PickedUnit[] =>
  units.filter(({ at }) => ([0, 1] as const).every((axis) => at[axis] >= Math.min(a[axis], b[axis]) && at[axis] <= Math.max(a[axis], b[axis])))

/** `shift` cut short where a unit would leave the roof, so the units keep their places among themselves. */
export function shiftWithin(points: PlanPoint[], shift: PlanPoint, edge: number, size: PlanPoint): PlanPoint {
  const along = (axis: 0 | 1) => {
    const values = points.map((p) => p[axis])
    // A unit already past the edge does not push the rest: it only cannot go further.
    const least = Math.min(0, edge - Math.min(...values))
    const most = Math.max(0, size[axis] - edge - Math.max(...values))
    return Math.min(Math.max(shift[axis], least), most)
  }
  return [along(0), along(1)]
}
